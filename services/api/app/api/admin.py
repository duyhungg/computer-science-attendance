from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.deps import DB, AdminUser
from app.core.errors import bad_request, conflict, not_found
from app.core.security import hash_password
from app.models import Class, Enrollment, Role, Student, User
from app.schemas import (
    AdminClassOut,
    AdminClassUpdate,
    AdminUserOut,
    AdminUserPage,
    AdminUserUpdate,
    AuditLogPage,
    ClassCreate,
    ClassOut,
    EnrollmentIn,
    TemporaryPasswordOut,
    UserCreate,
    UserOut,
)
from app.services import admin_service
from app.services.audit import audit

router = APIRouter(prefix="/admin", tags=["admin"])


@router.post("/users", response_model=UserOut, status_code=201)
def create_user(body: UserCreate, db: DB, admin: AdminUser) -> User:
    if body.role == Role.STUDENT and not body.student_code:
        raise bad_request("Sinh viên cần có mã sinh viên")
    user = User(
        email=body.email.lower(),
        password_hash=hash_password(body.password),
        full_name=body.full_name,
        role=body.role,
        must_change_password=body.must_change_password,
    )
    db.add(user)
    try:
        db.flush()
        if body.role == Role.STUDENT:
            assert body.student_code
            db.add(
                Student(user_id=user.id, student_code=body.student_code, full_name=body.full_name)
            )
            db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise conflict("Email hoặc mã sinh viên đã tồn tại") from exc
    audit(db, admin.id, "create", "user", user.id, after={"role": body.role})
    db.commit()
    return user


@router.post("/classes", response_model=ClassOut, status_code=201)
def create_class(body: ClassCreate, db: DB, admin: AdminUser) -> Class:
    lecturer = db.get(User, body.lecturer_id)
    if lecturer is None or lecturer.role != Role.LECTURER:
        raise bad_request("lecturer_id không phải giảng viên")
    cls = Class(**body.model_dump())
    db.add(cls)
    db.flush()
    audit(db, admin.id, "create", "class", cls.id)
    db.commit()
    return cls


@router.post("/classes/{class_id}/enrollments")
def enroll_students(
    class_id: int, body: EnrollmentIn, db: DB, admin: AdminUser
) -> dict[str, object]:
    if db.get(Class, class_id) is None:
        raise not_found("Không tìm thấy lớp")
    students = db.scalars(select(Student).where(Student.student_code.in_(body.student_codes))).all()
    found = {s.student_code for s in students}
    existing = set(db.scalars(select(Enrollment.student_id).where(Enrollment.class_id == class_id)))
    added = 0
    for s in students:
        if s.id not in existing:
            db.add(Enrollment(class_id=class_id, student_id=s.id))
            added += 1
    audit(db, admin.id, "enroll", "class", class_id, after={"added": added})
    db.commit()
    return {"added": added, "not_found": sorted(set(body.student_codes) - found)}


@router.get("/users", response_model=AdminUserPage)
def list_users(
    db: DB,
    admin: AdminUser,
    q: Annotated[str | None, Query(max_length=100)] = None,
    role: Annotated[str | None, Query(pattern="^(admin|lecturer|student)$")] = None,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> AdminUserPage:
    """Search by email, name or student code."""
    return admin_service.list_users(db, q, role, offset, limit)


@router.patch("/users/{user_id}", response_model=AdminUserOut)
def update_user(user_id: int, body: AdminUserUpdate, db: DB, admin: AdminUser) -> AdminUserOut:
    """Rename, or lock / unlock an account (locking ends its sessions)."""
    return admin_service.update_user(db, admin, user_id, body)


@router.post("/users/{user_id}/reset-password", response_model=TemporaryPasswordOut)
def reset_password(user_id: int, db: DB, admin: AdminUser) -> TemporaryPasswordOut:
    return TemporaryPasswordOut(password=admin_service.reset_password(db, admin, user_id))


@router.get("/classes", response_model=list[AdminClassOut])
def list_classes(
    db: DB, admin: AdminUser, q: Annotated[str | None, Query(max_length=100)] = None
) -> list[AdminClassOut]:
    return admin_service.list_classes(db, q)


@router.patch("/classes/{class_id}", status_code=204)
def change_lecturer(class_id: int, body: AdminClassUpdate, db: DB, admin: AdminUser) -> None:
    admin_service.change_lecturer(db, admin, class_id, body.lecturer_id)


@router.get("/audit-logs", response_model=AuditLogPage)
def audit_logs(
    db: DB,
    admin: AdminUser,
    action: Annotated[str | None, Query(max_length=80)] = None,
    entity: Annotated[str | None, Query(max_length=80)] = None,
    actor_id: int | None = None,
    before_id: int | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> AuditLogPage:
    """Newest first; page with before_id = next_before_id."""
    return admin_service.audit_logs(
        db, action=action, entity=entity, actor_id=actor_id, before_id=before_id, limit=limit
    )
