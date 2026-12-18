"""Small fixed-window rate limiter backed by Redis (in-memory fallback).

The client IP comes from `request.client.host`, which uvicorn fills from
X-Forwarded-For only for trusted proxies (`--forwarded-allow-ips`, see the Dockerfile).
"""

from __future__ import annotations

import hashlib
import time
from collections import defaultdict
from functools import lru_cache
from typing import TYPE_CHECKING

from fastapi import HTTPException, Request, status

from app.core.config import get_settings, parse_rate

if TYPE_CHECKING:
    from redis import Redis

_memory: dict[str, list[float]] = defaultdict(list)


@lru_cache
def _redis() -> Redis:
    from redis import Redis

    return Redis.from_url(get_settings().redis_url)


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _hit(key: str, window_seconds: int) -> int:
    if get_settings().queue_backend == "sync":  # tests / no Redis
        now = time.time()
        hits = [t for t in _memory[key] if now - t < window_seconds]
        hits.append(now)
        _memory[key] = hits
        return len(hits)
    r = _redis()
    count = int(r.incr(key))  # type: ignore[arg-type]
    if count == 1:
        r.expire(key, window_seconds)
    return count


def check(bucket: str, subject: str, spec: str) -> None:
    """Count one hit for `subject` (IP, user id, account name) and raise 429 over the limit.

    The subject is hashed so account names never appear in Redis keys.
    """
    limit, window = parse_rate(spec)
    digest = hashlib.sha256(subject.encode()).hexdigest()[:24]
    if _hit(f"rl:{bucket}:{digest}", window) > limit:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Thử lại sau ít phút")


def rate_limit(request: Request, bucket: str, limit: int, window_seconds: int) -> None:
    """Per-IP limit."""
    check(bucket, client_ip(request), f"{limit}/{window_seconds}")
