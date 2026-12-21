"""A whole class enrolling at once: per-student limits, one queued job each, queue position."""

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.models import EnrollmentJob
from app.queue import BACKGROUND_QUEUE
from app.services import recognition
from app.storage import get_storage
from tests.conftest import login, png
from tests.test_flow import API, RED, setup_class

GREEN, BLUE = (0, 160, 0), (0, 0, 200)


def selfies(colour: tuple[int, int, int]) -> list[Any]:
    return [("files", (f"{n}.png", png([colour]), "image/png")) for n in range(3)]


def student(client: TestClient, i: int) -> dict[str, str]:
    h = login(client, f"sv{i}@school.edu", "student-123")
    assert client.post(f"{API}/students/me/consent", headers=h).status_code == 201
    return h


@pytest.fixture
def no_worker(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Jobs stay pending, as when the worker has not reached them yet."""
    monkeypatch.setattr("app.api.student.enqueue", lambda *_a, **_k: None)
    yield
    # Storage outlives the test: delete the selfies no worker will ever pick up.
    db = get_sessionmaker()()
    storage = get_storage()
    for job in db.scalars(select(EnrollmentJob)):
        for key in job.storage_keys:
            storage.delete(key)
    db.close()


def status(client: TestClient, h: dict[str, str]) -> dict[str, Any]:
    r = client.get(f"{API}/students/me/face-enrollment", headers=h)
    assert r.status_code == 200
    return r.json()


def test_queue_position_and_one_pending_job_each(client, admin_headers, no_worker) -> None:
    setup_class(client, admin_headers)
    h1, h2 = student(client, 1), student(client, 2)
    assert (
        client.post(
            f"{API}/students/me/face-enrollment", headers=h1, files=selfies(RED)
        ).status_code
        == 202
    )
    assert (
        client.post(
            f"{API}/students/me/face-enrollment", headers=h2, files=selfies(GREEN)
        ).status_code
        == 202
    )

    assert status(client, h1)["queue_ahead"] == 0
    assert status(client, h2)["queue_ahead"] == 1
    assert status(client, h2)["last_job"]["status"] == "pending"

    # Sending again while waiting is refused and does not add a job.
    r = client.post(f"{API}/students/me/face-enrollment", headers=h1, files=selfies(RED))
    assert r.status_code == 409
    db = get_sessionmaker()()
    assert len(db.scalars(select(EnrollmentJob)).all()) == 2
    db.close()


def test_queue_ahead_is_null_when_nothing_waits(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    h = student(client, 1)
    assert status(client, h)["queue_ahead"] is None
    assert (
        client.post(f"{API}/students/me/face-enrollment", headers=h, files=selfies(RED)).status_code
        == 202
    )
    st = status(client, h)
    assert st["last_job"]["status"] == "done" and st["queue_ahead"] is None


def test_stale_pending_job_is_given_up_on_resend(client, admin_headers, no_worker) -> None:
    setup_class(client, admin_headers)
    h = student(client, 1)
    assert (
        client.post(f"{API}/students/me/face-enrollment", headers=h, files=selfies(RED)).status_code
        == 202
    )
    db = get_sessionmaker()()
    old = db.scalars(select(EnrollmentJob)).one()
    old_keys = list(old.storage_keys)
    old.created_at = datetime.now(UTC) - timedelta(
        minutes=get_settings().enrollment_stale_minutes + 1
    )
    db.commit()
    db.close()

    assert (
        client.post(f"{API}/students/me/face-enrollment", headers=h, files=selfies(RED)).status_code
        == 202
    )
    db = get_sessionmaker()()
    jobs = db.scalars(select(EnrollmentJob).order_by(EnrollmentJob.id)).all()
    assert [j.status for j in jobs] == ["failed", "pending"]
    assert jobs[0].storage_keys == [] and jobs[0].message
    db.close()
    storage = get_storage()
    for key in old_keys:  # the given-up selfies are deleted, not left for the worker
        with pytest.raises(FileNotFoundError):
            storage.get(key)
    # A stale job of another student does not count as waiting ahead either.
    assert status(client, h)["queue_ahead"] == 0


def test_enroll_limit_is_per_student_not_per_ip(client, admin_headers, monkeypatch) -> None:
    setup_class(client, admin_headers)
    monkeypatch.setattr(get_settings(), "rate_enroll_per_user", "2/3600")
    h1, h2 = student(client, 1), student(client, 2)
    for _ in range(2):
        r = client.post(f"{API}/students/me/face-enrollment", headers=h1, files=selfies(RED))
        assert r.status_code == 202
    r = client.post(f"{API}/students/me/face-enrollment", headers=h1, files=selfies(RED))
    assert r.status_code == 429
    # A classmate on the same IP is not affected.
    r = client.post(f"{API}/students/me/face-enrollment", headers=h2, files=selfies(GREEN))
    assert r.status_code == 202


def test_enroll_per_ip_cap_still_applies(client, admin_headers, monkeypatch) -> None:
    setup_class(client, admin_headers)
    monkeypatch.setattr(get_settings(), "rate_enroll_per_ip", "2/3600")
    hs = [student(client, i) for i in (1, 2, 3)]
    codes = [
        client.post(f"{API}/students/me/face-enrollment", headers=h, files=selfies(c)).status_code
        for h, c in zip(hs, (RED, GREEN, BLUE), strict=True)
    ]
    assert codes == [202, 202, 429]


def test_rematch_runs_as_a_background_job(client, admin_headers, monkeypatch) -> None:
    setup_class(client, admin_headers)
    sent: list[tuple[Any, tuple[Any, ...], str]] = []
    monkeypatch.setattr(recognition, "enqueue", lambda f, *a, queue: sent.append((f, a, queue)))
    h = student(client, 1)
    assert (
        client.post(f"{API}/students/me/face-enrollment", headers=h, files=selfies(RED)).status_code
        == 202
    )
    assert status(client, h)["last_job"]["status"] == "done"
    assert len(sent) == 1
    func, args, queue = sent[0]
    assert func is recognition.rematch_unknown_faces and queue == BACKGROUND_QUEUE
    assert len(args) == 1  # the student id only
