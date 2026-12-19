"""A lecturer adds one student to an existing class."""

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.db import get_sessionmaker
from app.models import AuditLog
from tests.conftest import login
from tests.test_flow import API, setup_class


def add(client: TestClient, class_id: int, h: dict[str, str], **body: str):  # type: ignore[no-untyped-def]
    return client.post(f"{API}/classes/{class_id}/students", headers=h, json=body)


def roster_codes(client: TestClient, class_id: int, h: dict[str, str]) -> set[str]:
    return {
        s["student_code"] for s in client.get(f"{API}/classes/{class_id}/roster", headers=h).json()
    }


def test_new_student_gets_an_account_with_their_email(client, admin_headers) -> None:
    class_id, lect = setup_class(client, admin_headers)
    r = add(
        client,
        class_id,
        lect,
        student_code="2621319",
        full_name="Nguyễn Văn B",
        email="B.Student@Gmail.com",
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["email"] == "b.student@gmail.com" and body["login"] == "2621319"
    assert body["password"]  # shown once, to hand to the student
    assert "2621319" in roster_codes(client, class_id, lect)
    # The student can sign in (and must then change the password).
    h = login(client, "2621319", body["password"])
    assert client.get(f"{API}/auth/me", headers=h).json()["must_change_password"] is True
    db = get_sessionmaker()()
    assert db.scalar(
        select(AuditLog).where(AuditLog.action == "enroll", AuditLog.entity_id == str(class_id))
    )
    db.close()


def test_without_email_uses_the_default_domain(client, admin_headers) -> None:
    class_id, lect = setup_class(client, admin_headers)
    r = add(client, class_id, lect, student_code="SV100", full_name="Trần C")
    assert r.status_code == 201, r.text
    assert r.json()["email"].startswith("sv100@")


def test_existing_student_is_enrolled_without_new_password(client, admin_headers) -> None:
    class_id, lect = setup_class(client, admin_headers)
    # SV001 already exists but enrolled; a fresh class to add them to:
    other = client.post(
        f"{API}/admin/classes",
        headers=admin_headers,
        json={
            "course_code": "CS102",
            "name": "Khoa học máy tính",
            "semester": "2026-1",
            "semester_end": "2027-01-31",
            "lecturer_id": client.get(f"{API}/auth/me", headers=lect).json()["id"],
        },
    ).json()["id"]
    r = add(client, other, lect, student_code="sv001", full_name="ignored")
    assert r.status_code == 201, r.text
    assert r.json()["password"] is None and r.json()["student_code"] == "SV001"
    assert (
        add(client, other, lect, student_code="SV001", full_name="x").status_code == 409
    )  # already in


def test_refuses_to_change_an_existing_accounts_email(client, admin_headers) -> None:
    """Otherwise a lecturer could put their own Gmail on a student and sign in as them."""
    class_id, lect = setup_class(client, admin_headers)
    other = client.post(
        f"{API}/admin/classes",
        headers=admin_headers,
        json={
            "course_code": "CS103",
            "name": "Lớp khác",
            "semester": "2026-1",
            "semester_end": "2027-01-31",
            "lecturer_id": client.get(f"{API}/auth/me", headers=lect).json()["id"],
        },
    ).json()["id"]
    r = add(client, other, lect, student_code="SV002", full_name="x", email="attacker@gmail.com")
    assert r.status_code == 409
    # The email of another account can't be reused for a new one either.
    r = add(client, class_id, lect, student_code="SV200", full_name="x", email="sv3@school.edu")
    assert r.status_code == 409


def test_only_the_class_lecturer_can_add(client, admin_headers) -> None:
    class_id, lect = setup_class(client, admin_headers)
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
    other_lect = login(client, "gv2@school.edu", "lecturer-456")
    assert add(client, class_id, other_lect, student_code="SV300", full_name="x").status_code == 403
    student = login(client, "sv1@school.edu", "student-123")
    assert add(client, class_id, student, student_code="SV300", full_name="x").status_code == 403
    assert add(client, 99999, lect, student_code="SV300", full_name="x").status_code == 404
    assert add(client, class_id, lect, student_code="bad code!", full_name="x").status_code == 422
    assert "SV300" not in roster_codes(client, class_id, lect)


def new_class(client: TestClient, h: dict[str, str], **over: object):  # type: ignore[no-untyped-def]
    body = {
        "course_code": "CS200",
        "name": "Khoa học máy tính",
        "semester": "2026-2",
        "semester_end": "2099-06-30",
    }
    return client.post(f"{API}/classes", headers=h, json={**body, **over})


def test_lecturer_creates_a_class_by_hand_and_pastes_students(client, admin_headers) -> None:
    _, lect = setup_class(client, admin_headers)
    r = new_class(client, lect)
    assert r.status_code == 201, r.text
    cid = r.json()["id"]
    assert cid in {c["id"] for c in client.get(f"{API}/classes", headers=lect).json()}
    rows = [
        {"student_code": "2621319", "full_name": "Nguyễn Văn B", "email": "b@gmail.com"},
        {"student_code": "SV001", "full_name": "đã có"},  # existing account: enrolled, no password
        {"student_code": "2621319", "full_name": "trùng dòng"},  # duplicate row: reported
        {"student_code": "SV002", "full_name": "x", "email": "takeover@gmail.com"},  # refused
    ]
    r = client.post(f"{API}/classes/{cid}/students/bulk", headers=lect, json={"students": rows})
    assert r.status_code == 200, r.text
    body = r.json()
    assert [a["student_code"] for a in body["added"]] == ["2621319", "SV001"]
    assert body["added"][0]["password"] and body["added"][1]["password"] is None
    assert [e["student_code"] for e in body["errors"]] == ["2621319", "SV002"]
    assert roster_codes(client, cid, lect) == {"2621319", "SV001"}


def test_manual_class_rules(client, admin_headers) -> None:
    class_id, lect = setup_class(client, admin_headers)
    assert new_class(client, lect, semester_end="2000-01-01").status_code == 400
    assert new_class(client, lect, course_code="").status_code == 422
    assert new_class(client, admin_headers).status_code == 403  # admin picks a lecturer elsewhere
    student = login(client, "sv1@school.edu", "student-123")
    assert new_class(client, student).status_code == 403
    rows = {"students": [{"student_code": "SV500", "full_name": "x"}]}
    assert (
        client.post(
            f"{API}/classes/{class_id}/students/bulk", headers=student, json=rows
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"{API}/classes/{class_id}/students/bulk", headers=lect, json={"students": []}
        ).status_code
        == 422
    )
