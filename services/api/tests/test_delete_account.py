"""Admin: delete an account with no attendance history; create a class by hand for a lecturer."""

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.db import get_sessionmaker
from app.models import (
    AttendanceRecord,
    AuditLog,
    Consent,
    Enrollment,
    FaceProfile,
    Student,
    User,
)
from tests.conftest import login, png
from tests.test_flow import API, RED, setup_class


def user_id(client: TestClient, admin: dict[str, str], q: str) -> int:
    (u,) = client.get(f"{API}/admin/users", headers=admin, params={"q": q}).json()["items"]
    return int(u["id"])


def delete(client: TestClient, admin: dict[str, str], uid: int):  # type: ignore[no-untyped-def]
    return client.delete(f"{API}/admin/users/{uid}", headers=admin)


def test_deletes_an_account_added_by_mistake(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    r = client.post(
        f"{API}/admin/users",
        headers=admin_headers,
        json={"email": "typo@school.edu", "full_name": "Gõ nhầm", "role": "lecturer"},
    )
    uid = r.json()["id"]
    assert delete(client, admin_headers, uid).status_code == 204
    with get_sessionmaker()() as db:
        assert db.get(User, uid) is None
        log = db.scalars(select(AuditLog).where(AuditLog.action == "delete")).one()
        assert log.entity == "user" and log.entity_id == str(uid)
    assert delete(client, admin_headers, uid).status_code == 404
    # The same email can be added again, correctly this time.
    r = client.post(
        f"{API}/admin/users",
        headers=admin_headers,
        json={"email": "typo@school.edu", "full_name": "Cô D", "role": "lecturer"},
    )
    assert r.status_code == 201


def test_student_without_attendance_goes_with_their_face_data(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    h = login(client, "sv1@school.edu")
    assert client.post(f"{API}/students/me/consent", headers=h).status_code == 201
    files = [("files", (f"{n}.png", png([RED]), "image/png")) for n in range(3)]
    assert (
        client.post(f"{API}/students/me/face-enrollment", headers=h, files=files).status_code == 202
    )
    uid = user_id(client, admin_headers, "sv1@")

    assert delete(client, admin_headers, uid).status_code == 204
    with get_sessionmaker()() as db:
        assert db.scalar(select(Student).where(Student.student_code == "SV001")) is None
        assert db.scalars(select(FaceProfile)).all() == []
        assert db.scalars(select(Consent)).all() == []
        assert len(db.scalars(select(Enrollment)).all()) == 3  # the other students stay
        # The student's own audit entries (consent, enrollment) stay, without an actor.
        assert db.scalars(select(AuditLog).where(AuditLog.action == "consent")).all()
        assert db.scalar(select(AuditLog.id).where(AuditLog.actor_id == uid)) is None
    # Their session ends with the account.
    assert client.get(f"{API}/auth/me", headers=h).status_code == 401


def test_refuses_accounts_with_classes_or_attendance(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    lect = user_id(client, admin_headers, "gv@")
    r = delete(client, admin_headers, lect)
    assert r.status_code == 409 and "phụ trách 1 lớp" in r.json()["detail"]

    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    with get_sessionmaker()() as db:
        st = db.scalar(select(Student).where(Student.student_code == "SV002"))
        assert st is not None
        db.add(AttendanceRecord(session_id=sess["id"], student_id=st.id, status="absent"))
        db.commit()
    r = delete(client, admin_headers, user_id(client, admin_headers, "sv2@"))
    assert r.status_code == 409 and "khoá" in r.json()["detail"]

    me = client.get(f"{API}/auth/me", headers=admin_headers).json()["id"]
    assert delete(client, admin_headers, me).status_code == 400
    assert delete(client, admin_headers, 99999).status_code == 404


def test_only_admins_delete(client, admin_headers) -> None:
    _, gv = setup_class(client, admin_headers)
    sv3 = user_id(client, admin_headers, "sv3@")
    for h in (gv, login(client, "sv4@school.edu")):
        assert delete(client, h, sv3).status_code == 403
    with get_sessionmaker()() as db:
        assert db.get(User, sv3) is not None


def test_admin_creates_a_class_by_hand_for_a_lecturer(client, admin_headers) -> None:
    _, gv = setup_class(client, admin_headers)
    lect = user_id(client, admin_headers, "gv@")
    body = {
        "course_code": "CS300",
        "name": "Thị giác máy tính",
        "semester": "2026-2",
        "semester_end": "2099-06-30",
    }
    r = client.post(f"{API}/classes", headers=admin_headers, json=body | {"lecturer_id": lect})
    assert r.status_code == 201, r.text
    assert r.json()["id"] in {c["id"] for c in client.get(f"{API}/classes", headers=gv).json()}
    # Without a lecturer the admin teaches it (as with an Excel import).
    r = client.post(f"{API}/classes", headers=admin_headers, json=body)
    assert r.status_code == 201
    # Only an active lecturer can be picked.
    sv1 = user_id(client, admin_headers, "sv1@")
    r = client.post(f"{API}/classes", headers=admin_headers, json=body | {"lecturer_id": sv1})
    assert r.status_code == 400
