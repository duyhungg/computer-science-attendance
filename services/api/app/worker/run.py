"""Worker entrypoint: `python -m app.worker.run`.

Warms up the face engine once, then processes the queues in priority order
(enrollment selfies before class photos).
"""

from redis import Redis
from rq import Queue, Worker

from app.core.config import get_settings
from app.queue import QUEUES
from app.services.recognition import engine


def main() -> None:
    s = get_settings()
    engine()  # load models before taking jobs
    conn = Redis.from_url(s.redis_url)
    Worker([Queue(q, connection=conn) for q in QUEUES], connection=conn).work()


if __name__ == "__main__":
    main()
