"""Weekly class timetable -> the dated class meetings in a range. Pure, no I/O (ADR 0004).

A timetable slot is a wall-clock rule ("Tuesday 18:00-20:30, Asia/Ho_Chi_Minh"), so it is kept
as local weekday + times; each meeting it produces is turned into UTC instants here.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from enum import StrEnum
from zoneinfo import ZoneInfo


class ExceptionKind(StrEnum):
    CANCELLED = "cancelled"  # no class that day (holiday, lecturer away)
    MOVED = "moved"  # held at another date / time / room


@dataclass(frozen=True)
class Slot:
    id: int
    weekday: int  # 0 = Monday ... 6 = Sunday (Python's date.weekday())
    start: time
    end: time
    room: str | None
    valid_from: date
    valid_to: date  # inclusive; normally the semester end


@dataclass(frozen=True)
class SlotException:
    id: int
    schedule_id: int
    on_date: date  # the regular date of the meeting it changes
    kind: ExceptionKind
    new_date: date | None = None
    new_start: time | None = None
    new_end: time | None = None
    new_room: str | None = None
    note: str | None = None


@dataclass(frozen=True)
class Occurrence:
    schedule_id: int
    occurrence_date: date  # regular date: identifies the meeting even when it is moved
    start: datetime  # UTC
    end: datetime  # UTC
    local_date: date  # the date it is actually held, local time
    room: str | None
    cancelled: bool = False
    moved: bool = False
    exception_id: int | None = None
    note: str | None = None


def _utc(day: date, at: time, tz: ZoneInfo) -> datetime:
    return datetime.combine(day, at, tzinfo=tz).astimezone(UTC)


def regular_dates(slot: Slot, first: date, last: date) -> list[date]:
    """The slot's regular meeting dates within [first, last] and its validity."""
    lo, hi = max(first, slot.valid_from), min(last, slot.valid_to)
    if lo > hi:
        return []
    day = lo + timedelta(days=(slot.weekday - lo.weekday()) % 7)
    out = []
    while day <= hi:
        out.append(day)
        day += timedelta(days=7)
    return out


def is_regular_date(slot: Slot, day: date) -> bool:
    return day.weekday() == slot.weekday and slot.valid_from <= day <= slot.valid_to


def _apply(slot: Slot, day: date, exc: SlotException | None, tz: ZoneInfo) -> Occurrence:
    if exc is None:
        return Occurrence(
            slot.id, day, _utc(day, slot.start, tz), _utc(day, slot.end, tz), day, slot.room
        )
    if exc.kind == ExceptionKind.CANCELLED:
        return Occurrence(
            slot.id,
            day,
            _utc(day, slot.start, tz),
            _utc(day, slot.end, tz),
            day,
            slot.room,
            cancelled=True,
            exception_id=exc.id,
            note=exc.note,
        )
    held = exc.new_date or day
    return Occurrence(
        slot.id,
        day,
        _utc(held, exc.new_start or slot.start, tz),
        _utc(held, exc.new_end or slot.end, tz),
        held,
        exc.new_room if exc.new_room is not None else slot.room,
        moved=True,
        exception_id=exc.id,
        note=exc.note,
    )


def occurrence_on(
    slot: Slot, day: date, exc: SlotException | None, tz: ZoneInfo
) -> Occurrence | None:
    """The meeting whose regular date is `day` (cancelled or moved applied), if there is one."""
    return _apply(slot, day, exc, tz) if is_regular_date(slot, day) else None


def occurrences(
    slots: Iterable[Slot],
    exceptions: Iterable[SlotException],
    first: date,
    last: date,
    tz: ZoneInfo,
    include_cancelled: bool = False,
) -> list[Occurrence]:
    """Meetings held (local date) within [first, last], sorted by start.

    A meeting moved into the range from a regular date outside it is included; one moved out
    of the range is not. Cancelled meetings are returned only with include_cancelled.
    """
    slot_list = list(slots)
    by_key = {(e.schedule_id, e.on_date): e for e in exceptions}
    out: list[Occurrence] = []
    for slot in slot_list:
        days = set(regular_dates(slot, first, last))
        # Regular dates outside the range whose meeting was moved into it.
        days |= {
            d
            for (sid, d), e in by_key.items()
            if sid == slot.id
            and e.kind == ExceptionKind.MOVED
            and e.new_date is not None
            and first <= e.new_date <= last
            and is_regular_date(slot, d)
        }
        for day in days:
            occ = _apply(slot, day, by_key.get((slot.id, day)), tz)
            if occ.cancelled and not include_cancelled:
                continue
            if first <= occ.local_date <= last:
                out.append(occ)
    return sorted(out, key=lambda o: (o.start, o.schedule_id))


def slots_overlap(a: Slot, b: Slot) -> bool:
    """Same weekday, overlapping times and overlapping validity."""
    return (
        a.weekday == b.weekday
        and a.start < b.end
        and b.start < a.end
        and a.valid_from <= b.valid_to
        and b.valid_from <= a.valid_to
    )


def can_open(occ: Occurrence, now: datetime, early: timedelta) -> bool:
    """A meeting can be started from shortly before its start until its end."""
    return not occ.cancelled and occ.start - early <= now <= occ.end


def clashing(spans: Sequence[tuple[datetime, datetime]]) -> set[int]:
    """Indexes of the [start, end) spans that overlap at least one other span."""
    order = sorted(range(len(spans)), key=lambda i: spans[i])
    out: set[int] = set()
    latest: int | None = None  # the span seen so far that ends last
    for i in order:
        if latest is not None and spans[i][0] < spans[latest][1]:
            out.update((i, latest))
        if latest is None or spans[i][1] > spans[latest][1]:
            latest = i
    return out
