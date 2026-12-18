"""Regression tests for the hardening pass: retention, consent, closed sessions,
multi-photo rounds, rate limits and permissions on newer endpoints."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.db import get_sessionmaker
from app.models import (
    AttendanceRecord,
    AttendanceRound,
    Detection,
    Enrollment,
    EnrollmentJob,
    FaceProfile,
    SessionPhoto,
)
from app.services import recognition
from app.services.recognition import cleanup_expired
from app.services.report_service import safe_cell
from app.storage import get_storage
from tests.conftest import login, png
from tests.test_flow import API, BLUE, GREEN, RED, enroll, setup_class, upload


def _ids(client: TestClient, gv: dict[str, str], class_id: int) -> dict[str, int]:
    roster = client.get(f"{API}/classes/{class_id}/roster", headers=gv).json()
    return {s["student_code"]: s["id"] for s in roster}


def _other_lecturer(client: TestClient, admin: dict[str, str]) -> dict[str, str]:
    client.post(
        f"{API}/admin/users",
        headers=admin,
        json={
            "email": "gv2@school.edu",
            "password": "lecturer-123",
            "full_name": "Cô B",
            "role": "lecturer",
        },
    )
    return login(client, "gv2@school.edu", "lecturer-123")


def test_same_student_in_two_photos_is_counted_once(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    ids = _ids(client, gv, class_id)
    enroll(client, 1, RED)
    enroll(client, 2, GREEN)
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    rnd = client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv).json()
    upload(client, gv, rnd["id"], [RED])
    upload(client, gv, rnd["id"], [RED, GREEN])

    res = client.get(f"{API}/rounds/{rnd['id']}/result", headers=gv).json()
    assert res["proposed_present_ids"] == sorted([ids["SV001"], ids["SV002"]])
    decisions = sorted(d["decision"] for d in res["detections"])
    assert decisions == ["duplicate", "matched", "matched"]
    assert res["needs_review_ids"] == []


def test_get_attendance_does_not_write_and_closed_session_is_frozen(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    rows = client.get(f"{API}/sessions/{sess['id']}/attendance", headers=gv).json()
    assert len(rows) == 4 and {r["status"] for r in rows} == {"absent"}
    db = get_sessionmaker()()
    assert db.scalars(select(AttendanceRecord)).all() == []  # a GET stores nothing
    db.close()

    rnd = client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv).json()
    upload(client, gv, rnd["id"], [])
    client.post(f"{API}/rounds/{rnd['id']}/confirm", headers=gv, json={"present_student_ids": []})
    assert client.post(f"{API}/sessions/{sess['id']}/close", headers=gv).status_code == 200

    # A student enrolled after closing does not appear in the closed session.
    client.post(
        f"{API}/admin/users",
        headers=admin_headers,
        json={
            "email": "late@school.edu",
            "password": "student-123",
            "full_name": "Muộn",
            "role": "student",
            "student_code": "SV005",
        },
    )
    client.post(
        f"{API}/admin/classes/{class_id}/enrollments",
        headers=admin_headers,
        json={"student_codes": ["SV005"]},
    )
    rows = client.get(f"{API}/sessions/{sess['id']}/attendance", headers=gv).json()
    assert len(rows) == 4
    db = get_sessionmaker()()
    assert len(db.scalars(select(AttendanceRecord)).all()) == 4
    db.close()


def test_confirmed_review_face_needs_current_consent(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    ids = _ids(client, gv, class_id)
    h1 = enroll(client, 1, RED)
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    rnd = client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv).json()
    upload(client, gv, rnd["id"], [RED])
    db = get_sessionmaker()()
    det = db.scalars(select(Detection)).one()
    det.decision = "review"  # as if the score had landed between the thresholds
    db.commit()
    db.close()

    assert client.delete(f"{API}/students/me/consent", headers=h1).status_code == 204
    r = client.post(
        f"{API}/rounds/{rnd['id']}/confirm",
        headers=gv,
        json={"present_student_ids": [ids["SV001"]]},
    )
    assert r.status_code == 200
    db = get_sessionmaker()()
    assert db.scalars(select(FaceProfile)).all() == []
    db.close()


def test_enrollment_selfies_deleted_even_when_worker_fails(
    client, admin_headers, monkeypatch
) -> None:
    setup_class(client, admin_headers)
    h = login(client, "sv1@school.edu", "student-123")
    client.post(f"{API}/students/me/consent", headers=h)

    def boom(*_args: object) -> None:
        raise RuntimeError("model crashed")

    monkeypatch.setattr(recognition, "enroll_faces", boom)
    files = [("files", (f"{n}.png", png([RED]), "image/png")) for n in range(3)]
    with TestClient(client.app, raise_server_exceptions=False) as c:
        c.post(f"{API}/students/me/face-enrollment", headers=h, files=files)
    db = get_sessionmaker()()
    job = db.scalars(select(EnrollmentJob)).one()
    assert job.status == "failed" and job.storage_keys == []
    db.close()
    root = get_storage().root  # type: ignore[attr-defined]
    assert not list((root / "enrollment").rglob("*-*"))


def test_cleanup_removes_stale_enrollment_jobs(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    db = get_sessionmaker()()
    student_id = db.scalar(select(Enrollment.student_id))
    storage = get_storage()
    storage.put("enrollment/stale/1", b"x", "image/png")
    db.add(
        EnrollmentJob(
            student_id=student_id,
            status="pending",
            storage_keys=["enrollment/stale/1"],
            created_at=datetime.now(UTC) - timedelta(days=2),
        )
    )
    db.commit()
    db.close()
    assert cleanup_expired()["enrollment_jobs"] == 1
    db = get_sessionmaker()()
    job = db.scalars(select(EnrollmentJob)).one()
    assert job.status == "failed" and job.storage_keys == []
    db.close()


def test_round_failure_does_not_stay_processing(client, admin_headers, monkeypatch) -> None:
    class_id, gv = setup_class(client, admin_headers)
    monkeypatch.setattr("app.api.lecturer.enqueue", lambda *_a: None)
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    rnd = client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv).json()
    upload(client, gv, rnd["id"], [BLUE])

    def boom(*_args: object, **_kw: object) -> None:
        raise RuntimeError("db gone")

    monkeypatch.setattr(recognition, "match_faces", boom)
    with pytest.raises(RuntimeError):
        recognition.process_round(rnd["id"])
    db = get_sessionmaker()()
    assert db.get(AttendanceRound, rnd["id"]).status == "review"  # type: ignore[union-attr]
    assert db.scalars(select(SessionPhoto)).one().status == "failed"
    db.close()


def test_login_rate_limit_is_per_account(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    for _ in range(10):
        r = client.post(f"{API}/auth/login", data={"username": "sv1@school.edu", "password": "x"})
        assert r.status_code == 401
    r = client.post(f"{API}/auth/login", data={"username": "sv1@school.edu", "password": "x"})
    assert r.status_code == 429
    # Another account from the same IP still works.
    login(client, "sv2@school.edu", "student-123")


def test_newer_endpoints_check_class_permission(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    other = _other_lecturer(client, admin_headers)
    sv = login(client, "sv1@school.edu", "student-123")
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    rnd = client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv).json()
    upload(client, gv, rnd["id"], [RED])
    result = client.get(f"{API}/rounds/{rnd['id']}/result", headers=gv).json()
    photo_id = result["photos"][0]["id"]

    for h in (other, sv):
        assert client.get(f"{API}/classes/{class_id}/stats", headers=h).status_code == 403
        assert client.get(f"{API}/classes/{class_id}/report.xlsx", headers=h).status_code == 403
        assert client.get(f"{API}/photos/{photo_id}/image", headers=h).status_code == 403
        assert client.get(f"{API}/rounds/{rnd['id']}/result", headers=h).status_code == 403
        r = client.get(f"{API}/sessions/{sess['id']}/suggestions", headers=h)
        assert r.status_code == 403
    ok = client.get(f"{API}/photos/{photo_id}/image", headers=gv)
    assert ok.status_code == 200 and ok.headers["content-type"] == "image/png"


def test_class_stats_counts_closed_sessions(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    ids = _ids(client, gv, class_id)
    enroll(client, 1, RED)
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    rnd = client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv).json()
    upload(client, gv, rnd["id"], [RED])
    client.post(
        f"{API}/rounds/{rnd['id']}/confirm",
        headers=gv,
        json={"present_student_ids": [ids["SV001"]]},
    )
    # Open sessions are not counted yet.
    stats = client.get(f"{API}/classes/{class_id}/stats", headers=gv).json()
    assert stats["closed_sessions"] == 0
    client.post(f"{API}/sessions/{sess['id']}/close", headers=gv)
    stats = client.get(f"{API}/classes/{class_id}/stats", headers=gv).json()
    assert stats["closed_sessions"] == 1
    assert stats["sessions"][0]["counts"]["present"] == 1
    assert stats["sessions"][0]["counts"]["absent"] == 3
    by_code = {s["student_code"]: s["counts"] for s in stats["students"]}
    assert by_code["SV001"]["present"] == 1 and by_code["SV002"]["absent"] == 1


def test_duplicate_pending_appeal_is_rejected(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    h = login(client, "sv1@school.edu", "student-123")
    url = f"{API}/students/me/attendance/{sess['id']}/appeals"
    assert client.post(url, headers=h, json={"reason": "Em có mặt"}).status_code == 201
    assert client.post(url, headers=h, json={"reason": "Em có mặt"}).status_code == 409


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ('=HYPERLINK("http://x")', '\'=HYPERLINK("http://x")'),
        ("+1", "'+1"),
        ("-2", "'-2"),
        ("@SUM(A1)", "'@SUM(A1)"),
        ("Nguyễn Văn A", "Nguyễn Văn A"),
        (3, 3),
    ],
)
def test_report_cells_never_become_formulas(value: object, expected: object) -> None:
    assert safe_cell(value) == expected
