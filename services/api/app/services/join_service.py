"""Students ask to join a class; the class's lecturer approves or rejects (ADR 0005)."""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import conflict, not_found
from app.models import Class, Enrollment, JoinRequest, JoinStatus, Student, User
from app.schemas import JoinRequestOut, OpenClassOut
from app.services.access import class_for
from app.services.audit import audit
from app.services.schedule_service import local_today

MAX_LISTED = 100


def _like(q: str) -> str:
    escaped = q.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def open_classes(db: Session, student: Student, q: str | None) -> list[OpenClassOut]:
    """Classes taking join requests whose semester has not ended, with the student's state."""
    query = (
        select(Class, User.full_name)
        .join(User, User.id == Class.lecturer_id)
        .where(Class.allow_join_requests.is_(True), Class.semester_end >= local_today())
        .order_by(Class.semester.desc(), Class.name)
        .limit(MAX_LISTED)
    )
    if q and q.strip():
        like = _like(q.strip())
        query = query.where(
            or_(
                func.lower(Class.name).like(like, escape="\\"),
                func.lower(Class.course_code).like(like, escape="\\"),
                func.lower(User.full_name).like(like, escape="\\"),
            )
        )
    rows = db.execute(query).all()
    ids = [c.id for c, _ in rows]
    enrolled = set(
        db.scalars(
            select(Enrollment.class_id).where(
                Enrollment.student_id == student.id, Enrollment.class_id.in_(ids or [-1])
            )
        )
    )
    requests = {
        r.class_id: r
        for r in db.scalars(
            select(JoinRequest).where(
                JoinRequest.student_id == student.id, JoinRequest.class_id.in_(ids or [-1])
            )
        )
    }
    out = []
    for cls, lecturer in rows:
        req = requests.get(cls.id)
        if cls.id in enrolled:
            state: str | None = "enrolled"
        elif req is not None and req.status != JoinStatus.APPROVED:
            state = req.status
        else:  # never asked, or approved and later removed from the class
            state = None
        out.append(
            OpenClassOut(
                id=cls.id,
                course_code=cls.course_code,
                name=cls.name,
                semester=cls.semester,
                semester_end=cls.semester_end,
                lecturer_name=lecturer,
                my_state=state,
                request_id=req.id if req is not None and state in ("pending", "rejected") else None,
            )
        )
    return out


def request_join(
    db: Session, user: User, student: Student, class_id: int, message: str | None
) -> JoinRequest:
    cls = db.get(Class, class_id)
    if cls is None or not cls.allow_join_requests or cls.semester_end < local_today():
        # The same answer whether the class exists or not: private classes stay unlisted.
        raise not_found("Lớp không tồn tại hoặc không nhận yêu cầu tham gia")
    if db.get(Enrollment, (cls.id, student.id)) is not None:
        raise conflict("Bạn đã ở trong lớp này")
    req = db.scalar(
        select(JoinRequest).where(
            JoinRequest.class_id == cls.id, JoinRequest.student_id == student.id
        )
    )
    if req is not None and req.status == JoinStatus.PENDING:
        raise conflict("Bạn đã gửi yêu cầu, đang chờ giảng viên duyệt")
    if req is None:
        req = JoinRequest(class_id=cls.id, student_id=student.id)
        db.add(req)
    # Asking again after a rejection (or after leaving the class) reopens the same request.
    req.status = JoinStatus.PENDING
    req.message = (message or "").strip() or None
    req.created_at = datetime.now(UTC)
    req.decided_at = None
    req.decided_by = None
    try:
        db.flush()
    except IntegrityError as exc:  # a double tap
        db.rollback()
        raise conflict("Bạn đã gửi yêu cầu, đang chờ giảng viên duyệt") from exc
    audit(db, user.id, "join_request", "class", cls.id, after={"request_id": req.id})
    db.commit()
    db.refresh(req)
    return req


def cancel_request(db: Session, user: User, student: Student, request_id: int) -> None:
    req = db.get(JoinRequest, request_id)
    if req is None or req.student_id != student.id:
        raise not_found("Không tìm thấy yêu cầu")
    if req.status != JoinStatus.PENDING:
        raise conflict("Yêu cầu đã được giảng viên xử lý")
    audit(db, user.id, "cancel_join_request", "class", req.class_id)
    db.delete(req)
    db.commit()


def _out(req: JoinRequest, student: Student, user: User) -> JoinRequestOut:
    return JoinRequestOut(
        id=req.id,
        class_id=req.class_id,
        student_id=student.id,
        student_code=student.student_code,
        full_name=student.full_name,
        email=user.email,
        message=req.message,
        status=req.status,
        created_at=req.created_at,
        decided_at=req.decided_at,
    )


def class_requests(db: Session, cls: Class, status: str | None) -> list[JoinRequestOut]:
    query = (
        select(JoinRequest, Student, User)
        .join(Student, Student.id == JoinRequest.student_id)
        .join(User, User.id == Student.user_id)
        .where(JoinRequest.class_id == cls.id)
        .order_by(JoinRequest.created_at)
    )
    if status:
        query = query.where(JoinRequest.status == status)
    return [_out(r, s, u) for r, s, u in db.execute(query).all()]


def decide(db: Session, user: User, request_id: int, approve: bool) -> JoinRequestOut:
    req = db.get(JoinRequest, request_id)
    if req is None:
        raise not_found("Không tìm thấy yêu cầu")
    cls = class_for(db, user, req.class_id)  # only this class's lecturer (or an admin)
    db.refresh(req, with_for_update=True)  # two lecturers' taps: one decision
    if req.status != JoinStatus.PENDING:
        raise conflict("Yêu cầu đã được xử lý")
    student = db.get(Student, req.student_id)
    assert student is not None  # FK, cascades on delete
    if approve and db.get(Enrollment, (cls.id, student.id)) is None:
        db.add(Enrollment(class_id=cls.id, student_id=student.id))
        audit(
            db,
            user.id,
            "enroll",
            "class",
            cls.id,
            after={"student_id": student.id, "join_request": req.id},
        )
    req.status = JoinStatus.APPROVED if approve else JoinStatus.REJECTED
    req.decided_at = datetime.now(UTC)
    req.decided_by = user.id
    audit(db, user.id, "approve_join" if approve else "reject_join", "join_request", req.id)
    db.commit()
    return _out(req, student, student.user)


def update_settings(db: Session, user: User, cls: Class, allow_join_requests: bool | None) -> Class:
    if allow_join_requests is not None and allow_join_requests != cls.allow_join_requests:
        before = {"allow_join_requests": cls.allow_join_requests}
        cls.allow_join_requests = allow_join_requests
        audit(
            db,
            user.id,
            "update",
            "class",
            cls.id,
            before=before,
            after={"allow_join_requests": allow_join_requests},
        )
        db.commit()
        db.refresh(cls)
    return cls
