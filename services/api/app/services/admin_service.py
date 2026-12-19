"""Admin: accounts, class ownership and the audit log. Every change is audited."""

from __future__ import annotations

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, aliased

from app.core.errors import bad_request, not_found
from app.core.security import hash_password
from app.models import AuditLog, Class, Enrollment, Role, Student, User
from app.schemas import (
    AdminClassOut,
    AdminUserOut,
    AdminUserPage,
    AdminUserUpdate,
    AuditLogOut,
    AuditLogPage,
)
from app.services.audit import audit
from app.services.roster_import import generate_password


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
        must_change_password=u.must_change_password,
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


def reset_password(db: Session, admin: User, user_id: int) -> str:
    """A temporary password the user must change at the next sign-in; old sessions end."""
    user = _get_user(db, user_id)
    if user.id == admin.id:
        raise bad_request("Đổi mật khẩu của chính bạn trong trang Tài khoản & bảo mật")
    password = generate_password()
    user.password_hash = hash_password(password)
    user.must_change_password = True
    user.token_version += 1
    audit(db, admin.id, "reset_password", "user", user.id)
    db.commit()
    return password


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
