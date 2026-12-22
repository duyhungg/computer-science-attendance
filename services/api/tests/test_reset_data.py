"""CLI reset-data: empties everything but admin accounts, and deletes the stored photos."""

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.cli import reset_data
from app.core.db import Base, get_sessionmaker
from app.models import AuditLog, Role, SessionPhoto, User
from app.storage import get_storage
from tests.conftest import login
from tests.test_flow import API, RED, STRANGER, enroll, setup_class, upload


def fill(client: TestClient, admin: dict[str, str]) -> list[str]:
    class_id, gv = setup_class(client, admin)
    enroll(client, 1, RED)
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    rnd = client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv).json()
    upload(client, gv, rnd["id"], [RED, STRANGER])
    with get_sessionmaker()() as db:
        keys = [k for k in db.scalars(select(SessionPhoto.storage_key)) if k]
    assert keys
    return keys


def test_dry_run_deletes_nothing(client, admin_headers) -> None:
    fill(client, admin_headers)
    counts = reset_data(confirm=False)
    assert counts["accounts"] == 5 and counts["classes"] == 1 and counts["photos"] == 1
    with get_sessionmaker()() as db:
        assert db.scalar(select(func.count()).select_from(User)) == 6


def test_keeps_only_admins(client, admin_headers) -> None:
    keys = fill(client, admin_headers)
    counts = reset_data(confirm=True)
    assert counts["files_deleted"] == len(keys)
    with get_sessionmaker()() as db:
        assert [u.email for u in db.scalars(select(User))] == ["admin@school.edu"]
        for table in Base.metadata.sorted_tables:
            if table.name in ("users", "audit_logs"):
                continue
            assert db.scalar(select(func.count()).select_from(table)) == 0, table.name
        (log,) = db.scalars(select(AuditLog))
        assert log.action == "reset" and log.actor_id is None
    storage = get_storage()
    for key in keys:
        try:
            storage.get(key)
        except FileNotFoundError:
            continue
        raise AssertionError("photo file still there")
    # The admin still signs in and sees an empty system.
    h = login(client, "admin@school.edu")
    assert client.get(f"{API}/admin/users", headers=h).json()["items"][0]["role"] == Role.ADMIN


def test_refuses_without_an_admin(client) -> None:
    import pytest

    with pytest.raises(SystemExit):
        reset_data(confirm=True)
