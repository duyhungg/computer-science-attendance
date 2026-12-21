"""Admin: accounts, class ownership and the audit log. Every change is audited."""

from __future__ import annotations

from typing import Any

from sqlalchemy import Select, delete, func, or_, select, update
from sqlalchemy.orm import Session, aliased

from app.core.errors import bad_request, conflict, not_found
from app.models import (
    Appeal,
    AttendanceRecord,
    AuditLog,
    Class,
    Enrollment,
    EnrollmentJob,
    MatchSuggestion,
    Role,
    RoundMark,
    Student,
    User,
)
from app.schemas import (
    AdminClassOut,
    AdminUserOut,
    AdminUserPage,
    AdminUserUpdate,
    AuditLogOut,
    AuditLogPage,
)
from app.services.audit import audit
from app.storage import get_storage


def _like(q: str) -> str:
    escaped = q.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _user_out(u: User, code: str | None) -> AdminUserOut:
    return AdminUserOut(
        id=u.id,
        email=u.email,
        full_name=u.full_name,
        role=u.role,
        is_active=u.is_active,
        student_code=code,
        google_linked=u.google_sub is not None,
        created_at=u.created_at,
    )


def list_users(
    db: Session, q: str | None, role: str | None, offset: int, limit: int
) -> AdminUserPage:
    query = select(User, Student.student_code).outerjoin(Student, Student.user_id == User.id)
    if role:
        query = query.where(User.role == role)
    if q and q.strip():
        like = _like(q.strip())
        query = query.where(
            or_(
                func.lower(User.email).like(like, escape="\\"),
                func.lower(User.full_name).like(like, escape="\\"),
                func.lower(Student.student_code).like(like, escape="\\"),
            )
        )
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = db.execute(query.order_by(User.id.desc()).offset(offset).limit(limit)).all()
    return AdminUserPage(items=[_user_out(u, code) for u, code in rows], total=total)


def _get_user(db: Session, user_id: int) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise not_found("Không tìm thấy tài khoản")
    return user


def update_user(db: Session, admin: User, user_id: int, body: AdminUserUpdate) -> AdminUserOut:
    user = _get_user(db, user_id)
    before = {"full_name": user.full_name, "is_active": user.is_active}
    if body.is_active is False and user.id == admin.id:
        raise bad_request("Không thể tự khoá tài khoản của chính mình")
    if body.full_name is not None:
        user.full_name = body.full_name.strip()
        if user.student is not None:
            user.student.full_name = user.full_name
    if body.is_active is not None and body.is_active != user.is_active:
        user.is_active = body.is_active
        if not body.is_active:
            user.token_version += 1  # refresh tokens stop working; access is checked per request
    after = {"full_name": user.full_name, "is_active": user.is_active}
    if after != before:
        audit(db, admin.id, "update", "user", user.id, before=before, after=after)
    db.commit()
    return _user_out(user, user.student.student_code if user.student else None)


def _exists(db: Session, query: Select[Any]) -> bool:
    return db.scalar(select(query.exists())) is True


def delete_user(db: Session, admin: User, user_id: int) -> None:
    """Delete an account that holds no attendance history (e.g. added with a wrong email).

    Attendance is a record of the class: an account that teaches a class, has attendance data,
    or made attendance decisions is refused; lock it instead. A student's face data, consents,
    class memberships and join requests go with the account.
    """
    user = _get_user(db, user_id)
    if user.id == admin.id:
        raise bad_request("Không thể tự xoá tài khoản của chính mình")
    taught = db.scalar(select(func.count(Class.id)).where(Class.lecturer_id == user.id)) or 0
    if taught:
        raise conflict(
            f"Tài khoản đang phụ trách {taught} lớp. Chuyển lớp cho giảng viên khác "
            "(tab Lớp học) trước khi xoá."
        )
    decided = (
        _exists(db, select(RoundMark).where(RoundMark.confirmed_by == user.id))
        or _exists(db, select(AttendanceRecord).where(AttendanceRecord.overridden_by == user.id))
        or _exists(db, select(MatchSuggestion).where(MatchSuggestion.decided_by == user.id))
        or _exists(db, select(Appeal).where(Appeal.resolved_by == user.id))
    )
    student = user.student
    has_attendance = student is not None and (
        _exists(db, select(AttendanceRecord).where(AttendanceRecord.student_id == student.id))
        or _exists(db, select(RoundMark).where(RoundMark.student_id == student.id))
        or _exists(db, select(Appeal).where(Appeal.student_id == student.id))
    )
    if decided or has_attendance:
        raise conflict(
            "Tài khoản đã có dữ liệu điểm danh nên không xoá được (cần giữ lịch sử của lớp). "
            "Hãy khoá tài khoản thay vì xoá."
        )
    before = {"role": user.role, "had_student_profile": student is not None}
    if student is not None:
        # Selfies still waiting for the worker: delete the files, the rows go with the student.
        storage = get_storage()
        for job in db.scalars(select(EnrollmentJob).where(EnrollmentJob.student_id == student.id)):
            for key in job.storage_keys:
                storage.delete(key)
    # The audit trail keeps what was done; the actor of this account's own entries becomes unknown.
    db.execute(update(AuditLog).where(AuditLog.actor_id == user.id).values(actor_id=None))
    db.expunge_all()
    # The database cascades the student profile, face data, consents, enrollments and requests.
    db.execute(delete(User).where(User.id == user_id))
    audit(db, admin.id, "delete", "user", user_id, before=before)
    db.commit()


def list_classes(db: Session, q: str | None) -> list[AdminClassOut]:
    counts = (
        select(Enrollment.class_id, func.count().label("n"))
        .group_by(Enrollment.class_id)
        .subquery()
    )
    query = (
        select(Class, User.full_name, func.coalesce(counts.c.n, 0))
        .join(User, User.id == Class.lecturer_id)
        .outerjoin(counts, counts.c.class_id == Class.id)
        .order_by(Class.semester.desc(), Class.name)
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
    return [
        AdminClassOut(
            id=c.id,
            course_code=c.course_code,
            name=c.name,
            semester=c.semester,
            semester_end=c.semester_end,
            lecturer_id=c.lecturer_id,
            lecturer_name=lecturer,
            students=n,
        )
        for c, lecturer, n in db.execute(query).all()
    ]


def change_lecturer(db: Session, admin: User, class_id: int, lecturer_id: int) -> None:
    cls = db.get(Class, class_id)
    if cls is None:
        raise not_found("Không tìm thấy lớp")
    lecturer = db.get(User, lecturer_id)
    if lecturer is None or lecturer.role != Role.LECTURER or not lecturer.is_active:
        raise bad_request("Người được chọn không phải giảng viên đang hoạt động")
    if cls.lecturer_id != lecturer_id:
        audit(
            db,
            admin.id,
            "change_lecturer",
            "class",
            cls.id,
            before={"lecturer_id": cls.lecturer_id},
            after={"lecturer_id": lecturer_id},
        )
        cls.lecturer_id = lecturer_id
        db.commit()


def audit_logs(
    db: Session,
    *,
    action: str | None,
    entity: str | None,
    actor_id: int | None,
    before_id: int | None,
    limit: int,
) -> AuditLogPage:
    actor = aliased(User)
    query = (
        select(AuditLog, actor.full_name)
        .outerjoin(actor, actor.id == AuditLog.actor_id)
        .order_by(AuditLog.id.desc())
        .limit(limit + 1)
    )
    if action:
        query = query.where(AuditLog.action == action)
    if entity:
        query = query.where(AuditLog.entity == entity)
    if actor_id is not None:
        query = query.where(AuditLog.actor_id == actor_id)
    if before_id is not None:
        query = query.where(AuditLog.id < before_id)
    rows = db.execute(query).all()
    items = [
        AuditLogOut(
            id=log.id,
            at=log.at,
            actor_id=log.actor_id,
            actor_name=name,
            action=log.action,
            entity=log.entity,
            entity_id=log.entity_id,
            before=log.before,
            after=log.after,
        )
        for log, name in rows[:limit]
    ]
    return AuditLogPage(items=items, next_before_id=items[-1].id if len(rows) > limit else None)
