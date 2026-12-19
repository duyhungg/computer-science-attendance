"""Appeals: the way a closed session's result is corrected (CLAUDE.md §4).

Accepting an appeal writes the lecturer's override on the student's record (it always wins over
the computed status) and recomputes the session; both are audited.
"""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import bad_request, conflict, not_found
from app.models import (
    Appeal,
    AppealStatus,
    AttendanceRecord,
    Class,
    ClassSession,
    Role,
    Student,
    User,
)
from app.schemas import AppealResolveIn, AppealView
from app.services import attendance_service
from app.services.access import session_for
from app.services.audit import audit

MAX_LISTED = 200


def lecturer_appeals(
    db: Session, user: User, *, session_id: int | None = None, status: str | None = None
) -> list[AppealView]:
    """Appeals of one session, or of all the lecturer's classes (an admin sees every class)."""
    query = (
        select(Appeal, Student, ClassSession, Class, AttendanceRecord.status)
        .join(Student, Student.id == Appeal.student_id)
        .join(ClassSession, ClassSession.id == Appeal.session_id)
        .join(Class, Class.id == ClassSession.class_id)
        .outerjoin(
            AttendanceRecord,
            (AttendanceRecord.session_id == Appeal.session_id)
            & (AttendanceRecord.student_id == Appeal.student_id),
        )
        .order_by(Appeal.created_at.desc())
        .limit(MAX_LISTED)
    )
    if session_id is not None:
        session_for(db, user, session_id)  # permission
        query = query.where(Appeal.session_id == session_id)
    elif user.role != Role.ADMIN:
        query = query.where(Class.lecturer_id == user.id)
    if status:
        query = query.where(Appeal.status == status)
    return [
        AppealView(
            id=a.id,
            session_id=sess.id,
            session_started_at=sess.started_at,
            class_id=cls.id,
            class_name=cls.name,
            student_id=st.id,
            student_code=st.student_code,
            full_name=st.full_name,
            reason=a.reason,
            status=a.status,
            response=a.response,
            created_at=a.created_at,
            resolved_at=a.resolved_at,
            current_status=current,
        )
        for a, st, sess, cls, current in db.execute(query).all()
    ]


def resolve(db: Session, user: User, appeal_id: int, body: AppealResolveIn) -> AppealView:
    appeal = db.get(Appeal, appeal_id)
    if appeal is None:
        raise not_found("Không tìm thấy khiếu nại")
    sess, _ = session_for(db, user, appeal.session_id)  # this class's lecturer, or an admin
    db.refresh(appeal, with_for_update=True)  # two taps: one decision
    if appeal.status != AppealStatus.PENDING:
        raise conflict("Khiếu nại đã được xử lý")
    if body.accept:
        if body.new_status is None:
            raise bad_request("Chọn trạng thái mới cho sinh viên")
        attendance_service.recompute(db, sess.id)  # an open session may not have records yet
        db.flush()
        rec = db.get(AttendanceRecord, (sess.id, appeal.student_id))
        if rec is None:
            raise bad_request("Sinh viên không có trong buổi này")
        before = {"status": rec.status, "override": rec.override_status, "note": rec.note}
        rec.override_status = body.new_status
        rec.overridden_by = user.id
        rec.note = f"Khiếu nại #{appeal.id} được chấp nhận"
        audit(
            db,
            user.id,
            "override",
            "attendance",
            f"{sess.id}:{appeal.student_id}",
            before=before,
            after={"override": body.new_status, "note": rec.note, "appeal": appeal.id},
        )
        db.flush()
        attendance_service.recompute(db, sess.id)
    appeal.status = AppealStatus.ACCEPTED if body.accept else AppealStatus.REJECTED
    appeal.response = (body.response or "").strip() or None
    appeal.resolved_by = user.id
    appeal.resolved_at = datetime.now(UTC)
    audit(
        db,
        user.id,
        "resolve_appeal",
        "appeal",
        appeal.id,
        after={"status": appeal.status, "new_status": body.new_status if body.accept else None},
    )
    db.commit()
    (view,) = [v for v in lecturer_appeals(db, user, session_id=sess.id) if v.id == appeal.id]
    return view


def my_appeals(db: Session, student: Student) -> list[Appeal]:
    return list(
        db.scalars(
            select(Appeal).where(Appeal.student_id == student.id).order_by(Appeal.created_at.desc())
        )
    )
