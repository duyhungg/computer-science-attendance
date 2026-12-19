"""Class timetable routes (ADR 0004). Thin: checks and logic live in schedule_service."""

from datetime import date, timedelta
from typing import Annotated

from fastapi import APIRouter, Query, Response

from app.core.deps import DB, LecturerUser
from app.core.errors import bad_request
from app.models import ClassSchedule, ScheduleException
from app.schemas import (
    OccurrenceOut,
    ScheduleExceptionIn,
    ScheduleExceptionOut,
    ScheduleIn,
    ScheduleOut,
)
from app.services import schedule_service
from app.services.access import class_for

router = APIRouter(tags=["schedule"])

MAX_RANGE_DAYS = 190


@router.get("/classes/{class_id}/schedules", response_model=list[ScheduleOut])
def list_schedules(class_id: int, db: DB, user: LecturerUser) -> list[ClassSchedule]:
    return schedule_service.list_schedules(db, class_for(db, user, class_id))


@router.post("/classes/{class_id}/schedules", response_model=ScheduleOut, status_code=201)
def create_schedule(class_id: int, body: ScheduleIn, db: DB, user: LecturerUser) -> ClassSchedule:
    return schedule_service.create_schedule(db, user, class_for(db, user, class_id), body)


@router.delete("/schedules/{schedule_id}", status_code=204)
def delete_schedule(schedule_id: int, db: DB, user: LecturerUser) -> Response:
    sched, _ = schedule_service.schedule_for(db, user, schedule_id)
    schedule_service.delete_schedule(db, user, sched)
    return Response(status_code=204)


@router.put("/schedules/{schedule_id}/exceptions", response_model=ScheduleExceptionOut)
def set_exception(
    schedule_id: int, body: ScheduleExceptionIn, db: DB, user: LecturerUser
) -> ScheduleException:
    """Cancel or move the meeting of `on_date` (replaces an earlier change of it)."""
    sched, cls = schedule_service.schedule_for(db, user, schedule_id)
    return schedule_service.set_exception(db, user, sched, cls, body)


@router.delete("/schedule-exceptions/{exception_id}", status_code=204)
def delete_exception(exception_id: int, db: DB, user: LecturerUser) -> Response:
    schedule_service.delete_exception(db, user, exception_id)
    return Response(status_code=204)


@router.get("/classes/{class_id}/occurrences", response_model=list[OccurrenceOut])
def class_occurrences(
    class_id: int,
    db: DB,
    user: LecturerUser,
    start: Annotated[date | None, Query(alias="from")] = None,
    end: Annotated[date | None, Query(alias="to")] = None,
) -> list[OccurrenceOut]:
    """Meetings in a range of local dates (default: today and the next 4 weeks)."""
    cls = class_for(db, user, class_id)
    first = start or schedule_service.local_today()
    last = end or first + timedelta(days=27)
    if last < first or (last - first).days > MAX_RANGE_DAYS:
        raise bad_request("Khoảng ngày không hợp lệ")
    return schedule_service.class_occurrences(db, [cls], first, last, include_cancelled=True)


@router.get("/schedule/today", response_model=list[OccurrenceOut])
def today(db: DB, user: LecturerUser) -> list[OccurrenceOut]:
    """Today's meetings of the signed-in lecturer's classes."""
    return schedule_service.lecturer_today(db, user)
