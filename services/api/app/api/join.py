"""Joining a class on request (ADR 0005). Thin: checks and logic live in join_service."""

from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from sqlalchemy import select

from app.core.deps import DB, LecturerUser, StudentUser
from app.core.errors import not_found
from app.core.ratelimit import rate_limit
from app.models import Class, JoinStatus, Student, User
from app.schemas import ClassOut, ClassSettingsIn, JoinRequestIn, JoinRequestOut, OpenClassOut
from app.services import join_service
from app.services.access import class_for

router = APIRouter(tags=["join"])


def _student(db: DB, user: User) -> Student:
    st = db.scalar(select(Student).where(Student.user_id == user.id))
    if st is None:
        raise not_found("Không tìm thấy hồ sơ sinh viên")
    return st


# ---------------- students


@router.get("/students/me/open-classes", response_model=list[OpenClassOut])
def open_classes(
    db: DB, user: StudentUser, q: Annotated[str | None, Query(max_length=100)] = None
) -> list[OpenClassOut]:
    """Classes taking join requests, searchable by name, course code or lecturer."""
    return join_service.open_classes(db, _student(db, user), q)


@router.post("/students/me/open-classes/{class_id}/join", status_code=201)
def request_join(
    class_id: int, body: JoinRequestIn, request: Request, db: DB, user: StudentUser
) -> dict[str, int]:
    rate_limit(request, "join-request", limit=30, window_seconds=3600)
    req = join_service.request_join(db, user, _student(db, user), class_id, body.message)
    return {"id": req.id}


@router.delete("/students/me/join-requests/{request_id}", status_code=204)
def cancel_request(request_id: int, db: DB, user: StudentUser) -> Response:
    join_service.cancel_request(db, user, _student(db, user), request_id)
    return Response(status_code=204)


# ---------------- lecturers


@router.patch("/classes/{class_id}", response_model=ClassOut)
def update_class(class_id: int, body: ClassSettingsIn, db: DB, user: LecturerUser) -> Class:
    cls = class_for(db, user, class_id)
    return join_service.update_settings(db, user, cls, body.allow_join_requests)


@router.get("/classes/{class_id}/join-requests", response_model=list[JoinRequestOut])
def class_requests(
    class_id: int, db: DB, user: LecturerUser, status: JoinStatus | None = None
) -> list[JoinRequestOut]:
    return join_service.class_requests(db, class_for(db, user, class_id), status)


@router.post("/join-requests/{request_id}/approve", response_model=JoinRequestOut)
def approve(request_id: int, db: DB, user: LecturerUser) -> JoinRequestOut:
    return join_service.decide(db, user, request_id, approve=True)


@router.post("/join-requests/{request_id}/reject", response_model=JoinRequestOut)
def reject(request_id: int, db: DB, user: LecturerUser) -> JoinRequestOut:
    return join_service.decide(db, user, request_id, approve=False)
