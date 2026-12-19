"""Class timetable: weekly slots, cancelled / moved meetings, and what is on today (ADR 0004)."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import bad_request, conflict, not_found
from app.domain.schedule import (
    ExceptionKind,
    Occurrence,
    Slot,
    SlotException,
    can_open,
    clashing,
    occurrence_on,
    occurrences,
    slots_overlap,
)
from app.models import (
    AttendanceRecord,
    Class,
    ClassSchedule,
    ClassSession,
    Enrollment,
    ScheduleException,
    Student,
    User,
)
from app.schemas import MyMeetingOut, OccurrenceOut, ScheduleExceptionIn, ScheduleIn
from app.services.access import class_for
from app.services.audit import audit


def now() -> datetime:
    """The clock (tests replace it)."""
    return datetime.now(UTC)


def local_today() -> date:
    return now().astimezone(get_settings().tz).date()


def open_early() -> timedelta:
    return timedelta(minutes=get_settings().schedule_open_early_minutes)


def to_slot(s: ClassSchedule) -> Slot:
    return Slot(s.id, s.weekday, s.start_time, s.end_time, s.room, s.valid_from, s.valid_to)


def to_exception(e: ScheduleException) -> SlotException:
    return SlotException(
        e.id,
        e.schedule_id,
        e.on_date,
        ExceptionKind(e.kind),
        e.new_date,
        e.new_start,
        e.new_end,
        e.new_room,
        e.note,
    )


def schedule_for(db: Session, user: User, schedule_id: int) -> tuple[ClassSchedule, Class]:
    sched = db.get(ClassSchedule, schedule_id)
    if sched is None:
        raise not_found("Không tìm thấy lịch học")
    return sched, class_for(db, user, sched.class_id)


def list_schedules(db: Session, cls: Class) -> list[ClassSchedule]:
    return list(
        db.scalars(
            select(ClassSchedule)
            .where(ClassSchedule.class_id == cls.id)
            .order_by(ClassSchedule.weekday, ClassSchedule.start_time)
        )
    )


def create_schedule(db: Session, user: User, cls: Class, body: ScheduleIn) -> ClassSchedule:
    if body.end_time <= body.start_time:
        raise bad_request("Giờ kết thúc phải sau giờ bắt đầu")
    valid_from = body.valid_from or local_today()
    valid_to = body.valid_to or cls.semester_end
    if valid_to > cls.semester_end:
        # Photos are deleted N days after the semester end: meetings can't run past it.
        raise bad_request("Lịch không được kéo dài quá ngày kết thúc học kỳ")
    if valid_from > valid_to:
        raise bad_request("Ngày bắt đầu áp dụng phải trước ngày kết thúc")
    sched = ClassSchedule(
        class_id=cls.id,
        weekday=body.weekday,
        start_time=body.start_time,
        end_time=body.end_time,
        room=(body.room or "").strip() or None,
        valid_from=valid_from,
        valid_to=valid_to,
    )
    new = Slot(0, sched.weekday, sched.start_time, sched.end_time, None, valid_from, valid_to)
    if any(slots_overlap(new, to_slot(s)) for s in list_schedules(db, cls)):
        raise conflict("Lịch này trùng giờ với một lịch khác của lớp")
    db.add(sched)
    db.flush()
    audit(db, user.id, "create", "schedule", sched.id, after=_describe(sched))
    db.commit()
    db.refresh(sched)
    return sched


def delete_schedule(db: Session, user: User, sched: ClassSchedule) -> None:
    """Sessions already held keep their data; they just lose the link to the slot."""
    audit(db, user.id, "delete", "schedule", sched.id, before=_describe(sched))
    db.delete(sched)
    db.commit()


def _describe(s: ClassSchedule) -> dict[str, object]:
    return {
        "weekday": s.weekday,
        "start": s.start_time.isoformat(timespec="minutes"),
        "end": s.end_time.isoformat(timespec="minutes"),
        "room": s.room,
        "valid_from": s.valid_from.isoformat(),
        "valid_to": s.valid_to.isoformat(),
    }


def _session_for_meeting(db: Session, schedule_id: int, day: date) -> ClassSession | None:
    return db.scalar(
        select(ClassSession).where(
            ClassSession.schedule_id == schedule_id, ClassSession.occurrence_date == day
        )
    )


def find_exception(db: Session, schedule_id: int, day: date) -> ScheduleException | None:
    return db.scalar(
        select(ScheduleException).where(
            ScheduleException.schedule_id == schedule_id, ScheduleException.on_date == day
        )
    )


def meeting(db: Session, sched: ClassSchedule, day: date) -> Occurrence | None:
    exc = find_exception(db, sched.id, day)
    return occurrence_on(to_slot(sched), day, to_exception(exc) if exc else None, get_settings().tz)


def set_exception(
    db: Session, user: User, sched: ClassSchedule, cls: Class, body: ScheduleExceptionIn
) -> ScheduleException:
    """Cancel or move one meeting (replacing an earlier change of the same meeting)."""
    if occurrence_on(to_slot(sched), body.on_date, None, get_settings().tz) is None:
        raise bad_request("Ngày này không có buổi học theo lịch")
    if _session_for_meeting(db, sched.id, body.on_date) is not None:
        raise conflict("Buổi này đã được điểm danh, không thể nghỉ hoặc dời")
    kind = ExceptionKind(body.kind)
    if kind == ExceptionKind.MOVED:
        changes = (body.new_date, body.new_start, body.new_end, body.new_room)
        if all(c is None for c in changes):
            raise bad_request("Cần chọn ngày, giờ hoặc phòng mới")
        start = body.new_start or sched.start_time
        end = body.new_end or sched.end_time
        if end <= start:
            raise bad_request("Giờ kết thúc phải sau giờ bắt đầu")
        if body.new_date is not None and body.new_date > cls.semester_end:
            raise bad_request("Không dời buổi ra ngoài học kỳ")
    exc = find_exception(db, sched.id, body.on_date)
    before = _describe_exception(exc) if exc else None
    if exc is None:
        exc = ScheduleException(schedule_id=sched.id, on_date=body.on_date)
        db.add(exc)
    moved = kind == ExceptionKind.MOVED
    exc.kind = kind.value
    exc.new_date = body.new_date if moved else None
    exc.new_start = body.new_start if moved else None
    exc.new_end = body.new_end if moved else None
    exc.new_room = ((body.new_room or "").strip() or None) if moved else None
    exc.note = (body.note or "").strip() or None
    exc.created_by = user.id
    db.flush()
    audit(
        db,
        user.id,
        "set",
        "schedule_exception",
        exc.id,
        before=before,
        after=_describe_exception(exc),
    )
    db.commit()
    db.refresh(exc)
    return exc


def delete_exception(db: Session, user: User, exception_id: int) -> None:
    exc = db.get(ScheduleException, exception_id)
    if exc is None:
        raise not_found("Không tìm thấy thay đổi lịch")
    schedule_for(db, user, exc.schedule_id)  # permission
    if _session_for_meeting(db, exc.schedule_id, exc.on_date) is not None:
        raise conflict("Buổi này đã được điểm danh, không thể hoàn tác")
    audit(db, user.id, "delete", "schedule_exception", exc.id, before=_describe_exception(exc))
    db.delete(exc)
    db.commit()


def _describe_exception(e: ScheduleException) -> dict[str, object]:
    return {
        "on_date": e.on_date.isoformat(),
        "kind": e.kind,
        "new_date": e.new_date.isoformat() if e.new_date else None,
        "new_start": e.new_start.isoformat(timespec="minutes") if e.new_start else None,
        "new_end": e.new_end.isoformat(timespec="minutes") if e.new_end else None,
        "new_room": e.new_room,
    }


def class_occurrences(
    db: Session,
    classes: Sequence[Class],
    first: date,
    last: date,
    include_cancelled: bool = False,
) -> list[OccurrenceOut]:
    """Meetings of these classes held within [first, last] (local dates), with their sessions."""
    if not classes or last < first:
        return []
    by_class = {c.id: c for c in classes}
    scheds = list(db.scalars(select(ClassSchedule).where(ClassSchedule.class_id.in_(by_class))))
    if not scheds:
        return []
    ids = [s.id for s in scheds]
    excs = db.scalars(select(ScheduleException).where(ScheduleException.schedule_id.in_(ids)))
    sessions = {
        (s.schedule_id, s.occurrence_date): s
        for s in db.scalars(select(ClassSession).where(ClassSession.schedule_id.in_(ids)))
    }
    class_of = {s.id: by_class[s.class_id] for s in scheds}
    at, early = now(), open_early()
    out: list[OccurrenceOut] = []
    for occ in occurrences(
        [to_slot(s) for s in scheds],
        [to_exception(e) for e in excs],
        first,
        last,
        get_settings().tz,
        include_cancelled=include_cancelled,
    ):
        cls = class_of[occ.schedule_id]
        sess = sessions.get((occ.schedule_id, occ.occurrence_date))
        out.append(
            OccurrenceOut(
                class_id=cls.id,
                class_name=cls.name,
                course_code=cls.course_code,
                schedule_id=occ.schedule_id,
                occurrence_date=occ.occurrence_date,
                start=occ.start,
                end=occ.end,
                room=occ.room,
                cancelled=occ.cancelled,
                moved=occ.moved,
                exception_id=occ.exception_id,
                note=occ.note,
                opens_at=occ.start - early,
                can_open=sess is None and can_open(occ, at, early),
                session_id=sess.id if sess else None,
                session_status=sess.status if sess else None,
            )
        )
    return out


def lecturer_today(db: Session, user: User) -> list[OccurrenceOut]:
    classes = list(db.scalars(select(Class).where(Class.lecturer_id == user.id)))
    today = local_today()
    return class_occurrences(db, classes, today, today, include_cancelled=True)


def _local_bounds(first: date, last: date) -> tuple[datetime, datetime]:
    """UTC instants spanning the local dates [first, last]."""
    tz = get_settings().tz
    lo = datetime.combine(first, time(), tzinfo=tz).astimezone(UTC)
    hi = datetime.combine(last + timedelta(days=1), time(), tzinfo=tz).astimezone(UTC)
    return lo, hi


def student_timetable(db: Session, student: Student, first: date, last: date) -> list[MyMeetingOut]:
    """The student's meetings in [first, last] across all their classes, with their status.

    Sessions opened outside the timetable are included too, so every held class shows up.
    Only the student's own record is read: nothing about classmates is returned.
    """
    classes = list(
        db.scalars(
            select(Class)
            .join(Enrollment, Enrollment.class_id == Class.id)
            .where(Enrollment.student_id == student.id)
        )
    )
    if not classes or last < first:
        return []
    by_class = {c.id: c for c in classes}
    lecturers = {
        u.id: u.full_name
        for u in db.scalars(select(User).where(User.id.in_({c.lecturer_id for c in classes})))
    }
    lo, hi = _local_bounds(first, last)
    ad_hoc = list(
        db.scalars(
            select(ClassSession).where(
                ClassSession.class_id.in_(by_class),
                ClassSession.schedule_id.is_(None),
                ClassSession.started_at >= lo,
                ClassSession.started_at < hi,
            )
        )
    )
    timetable = class_occurrences(db, classes, first, last, include_cancelled=True)
    session_ids = [o.session_id for o in timetable if o.session_id] + [s.id for s in ad_hoc]
    records = {
        r.session_id: r
        for r in db.scalars(
            select(AttendanceRecord).where(
                AttendanceRecord.student_id == student.id,
                AttendanceRecord.session_id.in_(session_ids or [-1]),
            )
        )
    }
    tz = get_settings().tz

    def meeting_out(cls: Class, session_id: int | None, held: dict[str, Any]) -> MyMeetingOut:
        rec = records.get(session_id) if session_id else None
        return MyMeetingOut(
            class_id=cls.id,
            class_name=cls.name,
            course_code=cls.course_code,
            lecturer_name=lecturers.get(cls.lecturer_id, ""),
            session_id=session_id,
            my_status=rec.status if rec else None,
            check_in_at=rec.check_in_at if rec else None,
            clash=False,
            **held,
        )

    out = [
        meeting_out(
            by_class[o.class_id],
            o.session_id,
            {
                "schedule_id": o.schedule_id,
                "occurrence_date": o.occurrence_date,
                "local_date": o.start.astimezone(tz).date(),
                "start": o.start,
                "end": o.end,
                "room": o.room,
                "cancelled": o.cancelled,
                "moved": o.moved,
                "note": o.note,
                "session_status": o.session_status,
            },
        )
        for o in timetable
    ] + [
        meeting_out(
            by_class[s.class_id],
            s.id,
            {
                "schedule_id": None,
                "occurrence_date": None,
                "local_date": s.started_at.astimezone(tz).date(),
                "start": s.started_at,
                "end": s.scheduled_end,
                "room": s.room,
                "cancelled": False,
                "moved": False,
                "note": None,
                "session_status": s.status,
            },
        )
        for s in ad_hoc
    ]
    out.sort(key=lambda m: (m.start, m.class_id))
    live = [(i, m.start, m.end) for i, m in enumerate(out) if not m.cancelled and m.end]
    for j in clashing([(a, b) for _, a, b in live]):
        out[live[j][0]].clash = True
    return out
