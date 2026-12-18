"""Small fixed-window rate limiter backed by Redis (in-memory fallback)."""

import time
from collections import defaultdict

from fastapi import HTTPException, Request, status

from app.core.config import get_settings

_memory: dict[str, list[float]] = defaultdict(list)


def rate_limit(request: Request, bucket: str, limit: int, window_seconds: int) -> None:
    ip = request.client.host if request.client else "unknown"
    key = f"rl:{bucket}:{ip}"
    s = get_settings()
    if s.queue_backend == "sync":  # tests / no Redis
        now = time.time()
        hits = [t for t in _memory[key] if now - t < window_seconds]
        hits.append(now)
        _memory[key] = hits
        count = len(hits)
    else:
        from redis import Redis

        r = Redis.from_url(s.redis_url)
        count = int(r.incr(key))
        if count == 1:
            r.expire(key, window_seconds)
    if count > limit:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Thử lại sau ít phút")
