"""Admin: accounts, class ownership and the audit log (admin only, all audited)."""

from fastapi.testclient import TestClient

from tests.conftest import login
from tests.test_flow import API, setup_class


def raw_login(client: TestClient, username: str, password: str):  # type: ignore[no-untyped-def]
    return client.post(f"{API}/auth/login", data={"username": username, "password": password})


def test_admin_manages_accounts(client: TestClient, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    sv1 = login(client, "sv1@school.edu", "student-123")
    users = client.get(f"{API}/admin/users", headers=admin_headers).json()
    assert users["total"] == 6  # admin, lecturer, 4 students
    page = client.get(f"{API}/admin/users", headers=admin_headers, params={"q": "sv00"}).json()
    assert page["total"] == 4 and {u["student_code"] for u in page["items"]} >= {"SV001"}
    role = client.get(f"{API}/admin/users", headers=admin_headers, params={"role": "lecturer"})
    (lect,) = role.json()["items"]
    (s1,) = client.get(f"{API}/admin/users", headers=admin_headers, params={"q": "sv1@"}).json()[
        "items"
    ]
    admin_id = client.get(f"{API}/auth/me", headers=admin_headers).json()["id"]

    # Lock: the student's open session and refresh token stop working at once.
    refresh = raw_login(client, "sv1@school.edu", "student-123").json()["refresh_token"]
    r = client.patch(
        f"{API}/admin/users/{s1['id']}", headers=admin_headers, json={"is_active": False}
    )
    assert r.status_code == 200 and r.json()["is_active"] is False
    assert client.get(f"{API}/auth/me", headers=sv1).status_code == 401
    assert raw_login(client, "sv1@school.edu", "student-123").status_code == 401
    assert client.post(f"{API}/auth/refresh", json={"refresh_token": refresh}).status_code == 401
    client.patch(f"{API}/admin/users/{s1['id']}", headers=admin_headers, json={"is_active": True})
    assert raw_login(client, "sv1@school.edu", "student-123").status_code == 200
    me_lock = {"is_active": False}
    assert (
        client.patch(
            f"{API}/admin/users/{admin_id}", headers=admin_headers, json=me_lock
        ).status_code
        == 400
    )
    assert (
        client.patch(f"{API}/admin/users/99999", headers=admin_headers, json=me_lock).status_code
        == 404
    )

    # Rename follows into the student profile (rosters, reports).
    client.patch(
        f"{API}/admin/users/{s1['id']}", headers=admin_headers, json={"full_name": "Lê Văn Một"}
    )
    roster = {
        s["student_code"]: s
        for s in client.get(f"{API}/classes/{class_id}/roster", headers=gv).json()
    }
    assert roster["SV001"]["full_name"] == "Lê Văn Một"

    # Reset password: a temporary one, to be changed at the next sign-in.
    r = client.post(f"{API}/admin/users/{s1['id']}/reset-password", headers=admin_headers)
    assert r.status_code == 200
    temp = r.json()["password"]
    assert raw_login(client, "sv1@school.edu", "student-123").status_code == 401
    h = login(client, "sv1@school.edu", temp)
    assert client.get(f"{API}/auth/me", headers=h).json()["must_change_password"] is True
    assert (
        client.post(
            f"{API}/admin/users/{admin_id}/reset-password", headers=admin_headers
        ).status_code
        == 400
    )

    # Accounts handed out with a temporary password.
    r = client.post(
        f"{API}/admin/users",
        headers=admin_headers,
        json={
            "email": "gv2@school.edu",
            "password": "temporary-1",
            "full_name": "Cô B",
            "role": "lecturer",
            "must_change_password": True,
        },
    )
    assert r.status_code == 201
    gv2 = login(client, "gv2@school.edu", "temporary-1")
    assert client.get(f"{API}/auth/me", headers=gv2).json()["must_change_password"] is True

    # Nobody but an admin gets in.
    for h in (gv, login(client, "sv2@school.edu", "student-123")):
        assert client.get(f"{API}/admin/users", headers=h).status_code == 403
        assert (
            client.patch(f"{API}/admin/users/{s1['id']}", headers=h, json=me_lock).status_code
            == 403
        )
        assert (
            client.post(f"{API}/admin/users/{s1['id']}/reset-password", headers=h).status_code
            == 403
        )
        assert client.get(f"{API}/admin/classes", headers=h).status_code == 403
        assert client.get(f"{API}/admin/audit-logs", headers=h).status_code == 403
    assert lect["role"] == "lecturer"


def test_admin_moves_a_class_and_reads_the_audit_log(client: TestClient, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    new = client.post(
        f"{API}/admin/users",
        headers=admin_headers,
        json={
            "email": "gv2@school.edu",
            "password": "lecturer-456",
            "full_name": "Cô B",
            "role": "lecturer",
        },
    ).json()
    gv2 = login(client, "gv2@school.edu", "lecturer-456")
    (c,) = client.get(f"{API}/admin/classes", headers=admin_headers).json()
    assert c["students"] == 4 and c["lecturer_name"] == "Thầy A"
    assert (
        client.get(f"{API}/admin/classes", headers=admin_headers, params={"q": "zzz"}).json() == []
    )

    student_id = client.get(
        f"{API}/admin/users", headers=admin_headers, params={"role": "student"}
    ).json()["items"][0]["id"]
    bad = client.patch(
        f"{API}/admin/classes/{class_id}", headers=admin_headers, json={"lecturer_id": student_id}
    )
    assert bad.status_code == 400
    assert (
        client.patch(
            f"{API}/admin/classes/99999", headers=admin_headers, json={"lecturer_id": new["id"]}
        ).status_code
        == 404
    )
    r = client.patch(
        f"{API}/admin/classes/{class_id}", headers=admin_headers, json={"lecturer_id": new["id"]}
    )
    assert r.status_code == 204
    assert client.get(f"{API}/classes/{class_id}", headers=gv2).status_code == 200
    assert client.get(f"{API}/classes/{class_id}", headers=gv).status_code == 403

    logs = client.get(f"{API}/admin/audit-logs", headers=admin_headers).json()
    assert logs["items"][0]["action"] == "change_lecturer"
    assert logs["items"][0]["after"] == {"lecturer_id": new["id"]}
    assert logs["items"][0]["actor_name"] == "Admin"
    only = client.get(
        f"{API}/admin/audit-logs", headers=admin_headers, params={"action": "create"}
    ).json()
    assert only["items"] and all(x["action"] == "create" for x in only["items"])
    # Paging: newest first, then older ones.
    p1 = client.get(f"{API}/admin/audit-logs", headers=admin_headers, params={"limit": 2}).json()
    assert len(p1["items"]) == 2 and p1["next_before_id"] == p1["items"][-1]["id"]
    p2 = client.get(
        f"{API}/admin/audit-logs",
        headers=admin_headers,
        params={"limit": 2, "before_id": p1["next_before_id"]},
    ).json()
    assert all(x["id"] < p1["next_before_id"] for x in p2["items"])
