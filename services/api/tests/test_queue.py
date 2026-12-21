"""Job routing: enrollment selfies jump ahead of class photos, background work goes last."""

from types import SimpleNamespace
from typing import Any

import pytest

from app import queue


class _FakeQueue:
    sent: list[tuple[str, Any, tuple[Any, ...]]] = []

    def __init__(self, name: str, connection: Any) -> None:
        self.name = name

    def enqueue(self, func: Any, *args: Any, job_timeout: int) -> None:
        _FakeQueue.sent.append((self.name, func, args))


@pytest.fixture
def rq_backend(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, Any, tuple[Any, ...]]]:
    _FakeQueue.sent = []
    monkeypatch.setattr(
        queue, "get_settings", lambda: SimpleNamespace(queue_backend="rq", redis_url="redis://x")
    )
    monkeypatch.setattr("rq.Queue", _FakeQueue)
    monkeypatch.setattr("redis.Redis.from_url", lambda _url: None)
    return _FakeQueue.sent


def test_enrollment_queue_is_taken_first() -> None:
    assert queue.QUEUES == (queue.ENROLLMENT_QUEUE, queue.DEFAULT_QUEUE, queue.BACKGROUND_QUEUE)


def test_enqueue_routes_to_the_named_queue(rq_backend: list[Any]) -> None:
    queue.enqueue(print, 1)
    queue.enqueue(print, 2, queue=queue.ENROLLMENT_QUEUE)
    assert [(name, args) for name, _f, args in rq_backend] == [
        ("attendance", (1,)),
        ("enrollment", (2,)),
    ]


def test_enqueue_rejects_unknown_queue(rq_backend: list[Any]) -> None:
    with pytest.raises(ValueError):
        queue.enqueue(print, 1, queue="nope")
    assert rq_backend == []
