"""Lecturers resolve appeals; accepting one overrides the closed session's result (§4)."""

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.db import get_sessionmaker
from app.models import AuditLog
from tests.conftest import login
from tests.test_flow import API, setup_class


def test_resolving_appeals(client: TestClient, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()["id"]
    assert client.post(f"{API}/sessions/{sess}/close", headers=gv).status_code == 200
    sv1 = login(client, "sv1@school.edu", "student-123")
    sv2 = login(client, "sv2@school.edu", "student-123")
    for h in (sv1, sv2):
        r = client.post(
            f"{API}/students/me/attendance/{sess}/appeals",
            headers=h,
            json={"reason": "Em ngồi bàn cuối, bị che"},
        )
        assert r.status_code == 201, r.text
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

    pending = client.get(f"{API}/appeals", headers=gv, params={"status": "pending"}).json()
    assert len(pending) == 2
    a1 = next(a for a in pending if a["student_code"] == "SV001")
    a2 = next(a for a in pending if a["student_code"] == "SV002")
    assert a1["current_status"] == "absent" and a1["class_id"] == class_id
    assert len(client.get(f"{API}/sessions/{sess}/appeals", headers=gv).json()) == 2

    # Only the class's lecturer (or an admin) sees and resolves them.
    accept = {"accept": True, "new_status": "present"}
    assert client.get(f"{API}/appeals", headers=other).json() == []
    for h in (other, sv1):
        assert (
            client.post(f"{API}/appeals/{a1['id']}/resolve", headers=h, json=accept).status_code
            == 403
        )
    assert client.get(f"{API}/sessions/{sess}/appeals", headers=other).status_code == 403
    assert client.post(f"{API}/appeals/99999/resolve", headers=gv, json=accept).status_code == 404

    # Accepting needs the new status, then overrides the closed session's record.
    r = client.post(f"{API}/appeals/{a1['id']}/resolve", headers=gv, json={"accept": True})
    assert r.status_code == 400
    bad = {"accept": True, "new_status": "absent"}  # an appeal can't make it worse
    assert client.post(f"{API}/appeals/{a1['id']}/resolve", headers=gv, json=bad).status_code == 422
    r = client.post(f"{API}/appeals/{a1['id']}/resolve", headers=gv, json=accept)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "accepted" and r.json()["current_status"] == "present"
    rows = {
        x["student_code"]: x
        for x in client.get(f"{API}/sessions/{sess}/attendance", headers=gv).json()
    }
    assert rows["SV001"]["status"] == "present" and rows["SV002"]["status"] == "absent"
    assert (
        client.post(f"{API}/appeals/{a1['id']}/resolve", headers=gv, json=accept).status_code == 409
    )

    # Rejecting keeps the result; the student sees the answer.
    r = client.post(
        f"{API}/appeals/{a2['id']}/resolve",
        headers=gv,
        json={"accept": False, "response": "Ảnh lượt 1 không có em"},
    )
    assert r.status_code == 200 and r.json()["current_status"] == "absent"
    (mine,) = client.get(f"{API}/students/me/appeals", headers=sv2).json()
    assert mine["status"] == "rejected" and mine["response"] == "Ảnh lượt 1 không có em"
    (mine,) = client.get(f"{API}/students/me/appeals", headers=sv1).json()
    assert mine["status"] == "accepted" and mine["resolved_at"]
    assert client.get(f"{API}/appeals", headers=gv, params={"status": "pending"}).json() == []

    with get_sessionmaker()() as db:
        actions = list(
            db.scalars(
                select(AuditLog.action).where(AuditLog.action.in_(["override", "resolve_appeal"]))
            )
        )
    assert sorted(actions) == ["override", "resolve_appeal", "resolve_appeal"]
