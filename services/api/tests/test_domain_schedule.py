from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from app.domain.schedule import (
    ExceptionKind,
    Occurrence,
    Slot,
    SlotException,
    can_open,
    clashing,
    occurrences,
    slots_overlap,
)

VN = ZoneInfo("Asia/Ho_Chi_Minh")
# Tuesday 18:00-20:30 (Computer Vision), semester 2027-01-04 .. 2027-01-31
TUE = Slot(1, 1, time(18), time(20, 30), "A5-202", date(2027, 1, 4), date(2027, 1, 31))


def test_weekly_meetings_in_utc() -> None:
    occ = occurrences([TUE], [], date(2027, 1, 1), date(2027, 1, 31), VN)
    assert [o.local_date for o in occ] == [date(2027, 1, d) for d in (5, 12, 19, 26)]
    # 18:00 in Vietnam (UTC+7) is 11:00 UTC
    assert occ[0].start == datetime(2027, 1, 5, 11, tzinfo=UTC)
    assert occ[0].end == datetime(2027, 1, 5, 13, 30, tzinfo=UTC)
    assert occ[0].room == "A5-202"


def test_validity_bounds_are_inclusive() -> None:
    slot = Slot(1, 1, time(18), time(20), None, date(2027, 1, 12), date(2027, 1, 19))
    occ = occurrences([slot], [], date(2027, 1, 1), date(2027, 3, 1), VN)
    assert [o.local_date for o in occ] == [date(2027, 1, 12), date(2027, 1, 19)]


def test_cancelled_meeting_is_hidden_unless_asked() -> None:
    exc = SlotException(7, 1, date(2027, 1, 12), ExceptionKind.CANCELLED, note="Nghỉ lễ")
    occ = occurrences([TUE], [exc], date(2027, 1, 1), date(2027, 1, 31), VN)
    assert date(2027, 1, 12) not in [o.local_date for o in occ]
    every = occurrences(
        [TUE], [exc], date(2027, 1, 1), date(2027, 1, 31), VN, include_cancelled=True
    )
    cancelled = [o for o in every if o.cancelled]
    assert len(cancelled) == 1 and cancelled[0].exception_id == 7 and cancelled[0].note == "Nghỉ lễ"


def test_moved_meeting_keeps_its_regular_date_as_identity() -> None:
    exc = SlotException(
        8,
        1,
        date(2027, 1, 12),
        ExceptionKind.MOVED,
        date(2027, 1, 14),
        time(7),
        time(9, 30),
        "B1-101",
    )
    occ = occurrences([TUE], [exc], date(2027, 1, 11), date(2027, 1, 17), VN)
    assert len(occ) == 1
    o = occ[0]
    assert (o.occurrence_date, o.local_date, o.room, o.moved) == (
        date(2027, 1, 12),
        date(2027, 1, 14),
        "B1-101",
        True,
    )
    assert o.start == datetime(2027, 1, 14, 0, tzinfo=UTC)


def test_moved_across_range_edges() -> None:
    # Regular 2027-01-12 moved to 2027-01-21: belongs to the week of the 21st, not the 12th.
    exc = SlotException(9, 1, date(2027, 1, 12), ExceptionKind.MOVED, date(2027, 1, 21))
    week_12 = occurrences([TUE], [exc], date(2027, 1, 11), date(2027, 1, 17), VN)
    week_21 = occurrences([TUE], [exc], date(2027, 1, 18), date(2027, 1, 24), VN)
    assert week_12 == []
    assert sorted(o.local_date for o in week_21) == [date(2027, 1, 19), date(2027, 1, 21)]
    # Only the time changes: same day, new hours.
    later = SlotException(10, 1, date(2027, 1, 26), ExceptionKind.MOVED, None, time(19), time(21))
    o = occurrences([TUE], [later], date(2027, 1, 26), date(2027, 1, 26), VN)[0]
    assert o.start == datetime(2027, 1, 26, 12, tzinfo=UTC) and o.room == "A5-202"


def test_exception_on_a_non_meeting_day_is_ignored() -> None:
    exc = SlotException(
        11, 1, date(2027, 1, 13), ExceptionKind.MOVED, date(2027, 1, 14)
    )  # a Wednesday
    occ = occurrences([TUE], [exc], date(2027, 1, 11), date(2027, 1, 17), VN)
    assert [o.local_date for o in occ] == [date(2027, 1, 12)]


def test_two_slots_sorted_by_start() -> None:
    thu = Slot(2, 3, time(7), time(9), None, date(2027, 1, 4), date(2027, 1, 31))
    occ = occurrences([thu, TUE], [], date(2027, 1, 4), date(2027, 1, 10), VN)
    assert [(o.schedule_id, o.local_date) for o in occ] == [
        (1, date(2027, 1, 5)),
        (2, date(2027, 1, 7)),
    ]


def test_overlap() -> None:
    same_evening = Slot(2, 1, time(20), time(21), None, date(2027, 1, 4), date(2027, 1, 31))
    back_to_back = Slot(3, 1, time(20, 30), time(22), None, date(2027, 1, 4), date(2027, 1, 31))
    other_day = Slot(4, 2, time(18), time(20, 30), None, date(2027, 1, 4), date(2027, 1, 31))
    next_term = Slot(5, 1, time(18), time(20, 30), None, date(2027, 2, 1), date(2027, 5, 31))
    assert slots_overlap(TUE, same_evening)
    assert not slots_overlap(TUE, back_to_back)
    assert not slots_overlap(TUE, other_day)
    assert not slots_overlap(TUE, next_term)


def test_open_window() -> None:
    o = Occurrence(
        1,
        date(2027, 1, 5),
        datetime(2027, 1, 5, 11, tzinfo=UTC),
        datetime(2027, 1, 5, 13, 30, tzinfo=UTC),
        date(2027, 1, 5),
        None,
    )
    early = timedelta(minutes=30)
    assert not can_open(o, datetime(2027, 1, 5, 10, 29, tzinfo=UTC), early)
    assert can_open(o, datetime(2027, 1, 5, 10, 30, tzinfo=UTC), early)
    assert can_open(o, datetime(2027, 1, 5, 13, 30, tzinfo=UTC), early)
    assert not can_open(o, datetime(2027, 1, 5, 13, 31, tzinfo=UTC), early)
    cancelled = Occurrence(**{**o.__dict__, "cancelled": True})
    assert not can_open(cancelled, datetime(2027, 1, 5, 11, tzinfo=UTC), early)


def test_clashing_spans() -> None:
    def span(h1: int, h2: int) -> tuple[datetime, datetime]:
        return datetime(2027, 1, 5, h1, tzinfo=UTC), datetime(2027, 1, 5, h2, tzinfo=UTC)

    assert clashing([]) == set()
    # 7-9 and 9-11 only touch; 8-12 overlaps both; 13-14 is alone.
    assert clashing([span(7, 9), span(9, 11), span(13, 14)]) == set()
    assert clashing([span(7, 9), span(9, 11), span(8, 12), span(13, 14)]) == {0, 1, 2}
    # A long span overlapping a later one after a short one in between.
    assert clashing([span(1, 10), span(2, 3), span(5, 6)]) == {0, 1, 2}
