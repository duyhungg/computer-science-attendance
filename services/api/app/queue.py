"""Background jobs. `sync` runs inline (tests); `rq` uses Redis."""

from collections.abc import Callable
from typing import Any

from app.core.config import get_settings


def enqueue(func: Callable[..., Any], *args: Any) -> None:
    s = get_settings()
    if s.queue_backend == "sync":
        func(*args)
        return
    from redis import Redis
    from rq import Queue

    Queue("attendance", connection=Redis.from_url(s.redis_url)).enqueue(
        func, *args, job_timeout=600
    )
