"""Background jobs. `sync` runs inline (tests); `rq` uses Redis."""

from collections.abc import Callable
from typing import Any

from app.core.config import get_settings

# A student waiting on their selfies should not queue behind class photos, and nobody waits
# on background work (re-matching unknown faces): workers take jobs from these queues in
# this order.
ENROLLMENT_QUEUE = "enrollment"
DEFAULT_QUEUE = "attendance"
BACKGROUND_QUEUE = "background"
QUEUES = (ENROLLMENT_QUEUE, DEFAULT_QUEUE, BACKGROUND_QUEUE)


def enqueue(func: Callable[..., Any], *args: Any, queue: str = DEFAULT_QUEUE) -> None:
    if queue not in QUEUES:
        raise ValueError(f"unknown queue {queue}")
    s = get_settings()
    if s.queue_backend == "sync":
        func(*args)
        return
    from redis import Redis
    from rq import Queue

    Queue(queue, connection=Redis.from_url(s.redis_url)).enqueue(func, *args, job_timeout=600)
