"""Students ask to join a class that takes requests; its lecturer approves (ADR 0005)."""

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.db import get_sessionmaker
from app.models import AuditLog
from tests.conftest import login
from tests.test_flow import API, setup_class


def make_user(client: TestClient, admin: dict[str, str], email: str, role: str, **extra: str):  # type: ignore[no-untyped-def]
    r = client.post(
        f"{API}/admin/users",
        headers=admin,
        json={"email": email, "password": "password-123", "full_name": "Người dùng", "role": role}
        | extra,
    )
    assert r.status_code == 201, r.text
    return login(client, email, "password-123")


def test_join_request_flow(client: TestClient, admin_headers) -> None:
    class_id, lect = setup_class(client, admin_headers)
    sv9 = make_user(client, admin_headers, "sv9@gmail.com", "student", student_code="SV009")
    sv1 = login(client, "sv1@school.edu", "student-123")
    other = make_user(client, admin_headers, "gv2@school.edu", "lecturer")

    def listed(h: dict[str, str], q: str | None = None) -> list[dict]:
        r = client.get(f"{API}/students/me/open-classes", headers=h, params={"q": q} if q else {})
        assert r.status_code == 200, r.text
        return r.json()

    def join(h: dict[str, str], msg: str | None = None):  # type: ignore[no-untyped-def]
        return client.post(
            f"{API}/students/me/open-classes/{class_id}/join", headers=h, json={"message": msg}
        )

    def pending() -> list[dict]:
        r = client.get(
            f"{API}/classes/{class_id}/join-requests", headers=lect, params={"status": "pending"}
        )
        assert r.status_code == 200, r.text
        return r.json()

    # Classes are private until the lecturer opens them to requests.
    assert listed(sv9) == []
    assert join(sv9).status_code == 404
    for h in (other, sv9):
        r = client.patch(f"{API}/classes/{class_id}", headers=h, json={"allow_join_requests": True})
        assert r.status_code == 403
    r = client.patch(f"{API}/classes/{class_id}", headers=lect, json={"allow_join_requests": True})
    assert r.status_code == 200 and r.json()["allow_join_requests"] is True

    (c,) = listed(sv9)
    assert c["id"] == class_id and c["lecturer_name"] == "Thầy A" and c["my_state"] is None
    assert listed(sv9, "nhập môn") == [c] and listed(sv9, "cs101") == [c]
    assert listed(sv9, "xyz") == [] and listed(sv9, "%") == []
    assert listed(sv1)[0]["my_state"] == "enrolled"
    assert join(sv1).status_code == 409

    # Ask, then the lecturer rejects; asking again reopens the request.
    assert join(sv9, "Em học nhóm 2").status_code == 201
    assert join(sv9).status_code == 409
    (req,) = pending()
    assert req["student_code"] == "SV009" and req["email"] == "sv9@gmail.com"
    assert req["message"] == "Em học nhóm 2"
    for h in (other, sv9):
        assert client.get(f"{API}/classes/{class_id}/join-requests", headers=h).status_code == 403
        assert client.post(f"{API}/join-requests/{req['id']}/approve", headers=h).status_code == 403
    r = client.post(f"{API}/join-requests/{req['id']}/reject", headers=lect)
    assert r.status_code == 200 and r.json()["status"] == "rejected"
    assert client.post(f"{API}/join-requests/{req['id']}/approve", headers=lect).status_code == 409
    assert listed(sv9)[0]["my_state"] == "rejected"
    assert pending() == []

    # Cancel a pending request.
    assert join(sv9).status_code == 201
    rid = listed(sv9)[0]["request_id"]
    assert client.delete(f"{API}/students/me/join-requests/{rid}", headers=sv1).status_code == 404
    assert client.delete(f"{API}/students/me/join-requests/{rid}", headers=sv9).status_code == 204
    assert listed(sv9)[0]["my_state"] is None

    # Approved: the student is in the roster (so recognition matches them in this class only).
    assert join(sv9).status_code == 201
    (req,) = pending()
    r = client.post(f"{API}/join-requests/{req['id']}/approve", headers=lect)
    assert r.status_code == 200 and r.json()["status"] == "approved"
    roster = client.get(f"{API}/classes/{class_id}/roster", headers=lect).json()
    assert "SV009" in {s["student_code"] for s in roster}
    assert listed(sv9)[0]["my_state"] == "enrolled"
    db = get_sessionmaker()()
    actions = set(db.scalars(select(AuditLog.action)))
    db.close()
    assert {"join_request", "reject_join", "approve_join", "enroll", "update"} <= actions

    # Closing the class to requests hides it again.
    client.patch(f"{API}/classes/{class_id}", headers=lect, json={"allow_join_requests": False})
    assert listed(sv9) == []
    # Lecturers can't use the student endpoints.
    assert client.get(f"{API}/students/me/open-classes", headers=lect).status_code == 403
