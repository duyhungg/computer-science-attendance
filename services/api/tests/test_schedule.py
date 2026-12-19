"""Class timetable (ADR 0004): weekly slots, cancelled / moved meetings, starting a meeting."""

from datetime import UTC, date, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.db import get_sessionmaker
from app.models import AuditLog, ClassSession
from app.services import schedule_service
from tests.conftest import login
from tests.test_flow import API, setup_class

# Tuesday 2027-01-05; Vietnam is UTC+7, so 18:00 there is 11:00 UTC.
TUE_1805 = datetime(2027, 1, 5, 11, 5, tzinfo=UTC)
CV = {"weekday": 1, "start_time": "18:00", "end_time": "20:30", "room": "A5-202"}


def at(value: str) -> datetime:
    """Compare instants, not strings: the offset depends on the database time zone."""
    return datetime.fromisoformat(value).astimezone(UTC)


class Clock:
    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.at = TUE_1805
        monkeypatch.setattr(schedule_service, "now", lambda: self.at)


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> Clock:
    return Clock(monkeypatch)


@pytest.fixture
def setup(client: TestClient, admin_headers: dict[str, str], clock: Clock):  # type: ignore[no-untyped-def]
    class_id, lect = setup_class(client, admin_headers, semester_end=date(2027, 1, 31))
    r = client.post(f"{API}/classes/{class_id}/schedules", headers=lect, json=CV)
    assert r.status_code == 201, r.text
    return class_id, lect, r.json()["id"]


def open_meeting(client: TestClient, class_id: int, h: dict[str, str], sid: int, day: str):  # type: ignore[no-untyped-def]
    return client.post(
        f"{API}/classes/{class_id}/sessions",
        headers=h,
        json={"schedule_id": sid, "occurrence_date": day},
    )


def test_today_and_starting_a_meeting_uses_the_scheduled_time(client, setup) -> None:
    class_id, lect, sid = setup
    sched = client.get(f"{API}/classes/{class_id}/schedules", headers=lect).json()
    assert sched[0]["valid_from"] == "2027-01-05" and sched[0]["valid_to"] == "2027-01-31"

    today = client.get(f"{API}/schedule/today", headers=lect).json()
    assert len(today) == 1 and today[0]["can_open"] is True and today[0]["room"] == "A5-202"
    assert at(today[0]["opens_at"]) == datetime(2027, 1, 5, 10, 30, tzinfo=UTC)  # 17:30

    r = open_meeting(client, class_id, lect, sid, "2027-01-05")
    assert r.status_code == 201, r.text
    sess = r.json()
    # Started at 18:05 but the grace period counts from 18:00.
    assert at(sess["started_at"]) == datetime(2027, 1, 5, 11, 0, tzinfo=UTC)
    assert at(sess["scheduled_end"]) == datetime(2027, 1, 5, 13, 30, tzinfo=UTC)
    assert (sess["room"], sess["occurrence_date"]) == ("A5-202", "2027-01-05")

    assert open_meeting(client, class_id, lect, sid, "2027-01-05").status_code == 409
    today = client.get(f"{API}/schedule/today", headers=lect).json()
    assert today[0]["session_id"] == sess["id"] and today[0]["can_open"] is False
    # An ad-hoc session is still possible (e.g. a make-up class).
    assert (
        client.post(f"{API}/classes/{class_id}/sessions", headers=lect, json={}).status_code == 201
    )


@pytest.mark.parametrize(
    ("at", "ok"),
    [
        (datetime(2027, 1, 5, 10, 29, tzinfo=UTC), False),  # 17:29, more than 30 min early
        (datetime(2027, 1, 5, 10, 31, tzinfo=UTC), True),  # 17:31
        (datetime(2027, 1, 5, 13, 29, tzinfo=UTC), True),  # 20:29
        (datetime(2027, 1, 5, 13, 31, tzinfo=UTC), False),  # 20:31, over
    ],
)
def test_start_window(client, setup, clock, at, ok) -> None:
    class_id, lect, sid = setup
    clock.at = at
    r = open_meeting(client, class_id, lect, sid, "2027-01-05")
    assert (r.status_code == 201) is ok, r.text
    if not ok:
        assert r.status_code == 400


def test_schedule_validation(client, setup) -> None:
    class_id, lect, sid = setup
    post = lambda body: client.post(f"{API}/classes/{class_id}/schedules", headers=lect, json=body)  # noqa: E731
    assert post({**CV, "start_time": "20:30", "end_time": "18:00"}).status_code == 400
    assert post({**CV, "start_time": "20:00", "end_time": "21:00"}).status_code == 409  # overlaps
    assert (
        post({**CV, "start_time": "20:30", "end_time": "22:00"}).status_code == 201
    )  # back to back
    assert post({**CV, "weekday": 3, "valid_to": "2027-03-01"}).status_code == 400  # past semester
    assert post({**CV, "weekday": 7}).status_code == 422
    # A date that is not a Tuesday is not a meeting.
    assert open_meeting(client, class_id, lect, sid, "2027-01-06").status_code == 400


def test_cancel_and_undo_a_meeting(client, setup, clock) -> None:
    class_id, lect, sid = setup
    r = client.put(
        f"{API}/schedules/{sid}/exceptions",
        headers=lect,
        json={"on_date": "2027-01-12", "kind": "cancelled", "note": "Nghỉ lễ"},
    )
    assert r.status_code == 200, r.text
    exc_id = r.json()["id"]
    occ = client.get(
        f"{API}/classes/{class_id}/occurrences?from=2027-01-11&to=2027-01-17", headers=lect
    ).json()
    assert [(o["occurrence_date"], o["cancelled"], o["note"]) for o in occ] == [
        ("2027-01-12", True, "Nghỉ lễ")
    ]

    clock.at = datetime(2027, 1, 12, 11, 5, tzinfo=UTC)
    assert open_meeting(client, class_id, lect, sid, "2027-01-12").status_code == 409
    assert client.delete(f"{API}/schedule-exceptions/{exc_id}", headers=lect).status_code == 204
    assert open_meeting(client, class_id, lect, sid, "2027-01-12").status_code == 201
    # The meeting has been held: it can no longer be cancelled or moved.
    r = client.put(
        f"{API}/schedules/{sid}/exceptions",
        headers=lect,
        json={"on_date": "2027-01-12", "kind": "cancelled"},
    )
    assert r.status_code == 409
    db = get_sessionmaker()()
    actions = [
        a.action
        for a in db.scalars(select(AuditLog).where(AuditLog.entity == "schedule_exception"))
    ]
    db.close()
    assert actions == ["set", "delete"]


def test_move_a_meeting(client, setup, clock) -> None:
    class_id, lect, sid = setup
    body = {
        "on_date": "2027-01-19",
        "kind": "moved",
        "new_date": "2027-01-21",
        "new_start": "07:00",
        "new_end": "09:30",
        "new_room": "B1-101",
    }
    assert (
        client.put(f"{API}/schedules/{sid}/exceptions", headers=lect, json=body).status_code == 200
    )
    week = client.get(
        f"{API}/classes/{class_id}/occurrences?from=2027-01-18&to=2027-01-24", headers=lect
    ).json()
    assert len(week) == 1
    assert (
        week[0]["moved"]
        and week[0]["room"] == "B1-101"
        and at(week[0]["start"]) == datetime(2027, 1, 21, 0, 0, tzinfo=UTC)
    )

    clock.at = datetime(2027, 1, 21, 0, 10, tzinfo=UTC)  # Thursday 07:10
    r = open_meeting(client, class_id, lect, sid, "2027-01-19")  # identified by its regular date
    assert r.status_code == 201, r.text
    assert (
        at(r.json()["started_at"]) == datetime(2027, 1, 21, 0, 0, tzinfo=UTC)
        and r.json()["room"] == "B1-101"
    )

    bad = {**body, "on_date": "2027-01-26", "new_start": "10:00", "new_end": "09:00"}
    assert (
        client.put(f"{API}/schedules/{sid}/exceptions", headers=lect, json=bad).status_code == 400
    )
    outside = {**body, "on_date": "2027-01-26", "new_date": "2027-02-10"}
    assert (
        client.put(f"{API}/schedules/{sid}/exceptions", headers=lect, json=outside).status_code
        == 400
    )
    not_a_meeting = {"on_date": "2027-01-27", "kind": "cancelled"}
    assert (
        client.put(
            f"{API}/schedules/{sid}/exceptions", headers=lect, json=not_a_meeting
        ).status_code
        == 400
    )
    empty_move = {"on_date": "2027-01-26", "kind": "moved"}
    assert (
        client.put(f"{API}/schedules/{sid}/exceptions", headers=lect, json=empty_move).status_code
        == 400
    )


def test_deleting_a_schedule_keeps_held_sessions(client, setup) -> None:
    class_id, lect, sid = setup
    sess_id = open_meeting(client, class_id, lect, sid, "2027-01-05").json()["id"]
    assert client.delete(f"{API}/schedules/{sid}", headers=lect).status_code == 204
    db = get_sessionmaker()()
    sess = db.get(ClassSession, sess_id)
    assert sess is not None and sess.schedule_id is None
    db.close()
    assert client.get(f"{API}/classes/{class_id}/schedules", headers=lect).json() == []


def test_timetable_permissions(client, admin_headers, setup) -> None:
    class_id, lect, sid = setup
    client.post(
        f"{API}/admin/users",
        headers=admin_headers,
        json={
            "email": "gv2@school.edu",
            "password": "lecturer-456",
            "full_name": "Cô B",
            "role": "lecturer",
        },
    )
    other = login(client, "gv2@school.edu", "lecturer-456")
    student = login(client, "sv1@school.edu", "student-123")
    for h in (other, student):
        assert client.get(f"{API}/classes/{class_id}/schedules", headers=h).status_code == 403
        assert (
            client.post(
                f"{API}/classes/{class_id}/schedules", headers=h, json={**CV, "weekday": 4}
            ).status_code
            == 403
        )
        assert client.delete(f"{API}/schedules/{sid}", headers=h).status_code == 403
        r = client.put(
            f"{API}/schedules/{sid}/exceptions",
            headers=h,
            json={"on_date": "2027-01-12", "kind": "cancelled"},
        )
        assert r.status_code == 403
        assert client.get(f"{API}/classes/{class_id}/occurrences", headers=h).status_code == 403
        assert open_meeting(client, class_id, h, sid, "2027-01-05").status_code == 403
    assert client.get(f"{API}/schedule/today", headers=other).json() == []
    assert client.get(f"{API}/schedule/today", headers=student).status_code == 403
    assert client.delete(f"{API}/schedules/99999", headers=lect).status_code == 404
    # A slot of another class can't be used to open a session here.
    other_class = client.post(
        f"{API}/admin/classes",
        headers=admin_headers,
        json={
            "course_code": "CS9",
            "name": "Khác",
            "semester": "2026-2",
            "semester_end": "2027-01-31",
            "lecturer_id": client.get(f"{API}/auth/me", headers=lect).json()["id"],
        },
    ).json()["id"]
    assert open_meeting(client, other_class, lect, sid, "2027-01-05").status_code == 404
    half = client.post(
        f"{API}/classes/{class_id}/sessions", headers=lect, json={"schedule_id": sid}
    )
    assert half.status_code == 400
