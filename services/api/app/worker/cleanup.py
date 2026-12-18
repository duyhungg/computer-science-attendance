"""Retention job: `python -m app.worker.cleanup` (run daily from cron / scheduler)."""

from app.services.recognition import cleanup_expired

if __name__ == "__main__":
    print(cleanup_expired())
