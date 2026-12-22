from functools import lru_cache
from typing import Self
from zoneinfo import ZoneInfo

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_WEAK_SECRET_PREFIXES = ("change-me", "secret", "test")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: str = "development"
    database_url: str = "postgresql+psycopg://postgres:postgres@localhost:5432/attendance"
    redis_url: str = "redis://localhost:6379/0"
    # "rq" in production, "sync" runs jobs inline (tests, quick local runs)
    queue_backend: str = "rq"

    jwt_secret: str = "change-me"
    jwt_access_minutes: int = 30
    jwt_refresh_days: int = 7

    # "local" stores under storage_local_dir; "s3" works with S3 / Cloudflare R2 / SeaweedFS
    storage_backend: str = "local"
    storage_local_dir: str = "./data/storage"
    s3_endpoint_url: str | None = None
    s3_bucket: str = "attendance"
    s3_access_key: str | None = None
    s3_secret_key: str | None = None
    s3_region: str = "us-east-1"
    presigned_url_seconds: int = 300

    face_engine: str = "insightface"  # or "fake"
    match_threshold_high: float = 0.55
    match_threshold_low: float = 0.35  # ADR 0008
    # Comparing with one person only, with no classmates to tell a look-alike apart: late
    # enrollment suggestions, and whether the selfies of one enrollment show one person.
    match_single_min: float = 0.40
    # Gap rule (ADR 0007): a score below `high` still counts as seen when it is at least
    # match_gap_score and leads the second most similar student of the class by match_min_gap.
    # match_min_gap=0 turns it off.
    match_gap_score: float = 0.45
    match_min_gap: float = 0.12
    min_face_quality: float = 0.5
    enrollment_min_photos: int = 3
    enrollment_max_photos: int = 5
    max_confirmed_profiles: int = 10
    # Selfies of an enrollment job that never finished are deleted after this many hours.
    enrollment_job_max_hours: int = 6

    max_upload_mb: int = 10
    retention_days_after_semester: int = 30
    cors_origins: str = "http://localhost:3000"
    consent_version: str = "2026-01"
    # Imported students get the login email "<student_code>@<domain>"; they can also log in with
    # the bare student code.
    student_email_domain: str = "students.local"
    # Sign in with Google. Empty client id = feature off (the button is hidden).
    google_client_id: str = ""
    # Secret of the same OAuth client. Set = the login page shows the app's own Google button
    # (authorization-code popup) instead of Google's, which personalises itself with the
    # browser's Google account. Empty = Google's button. Never logged or sent to the browser.
    google_client_secret: str = ""
    # Google Workspace domains of the school, comma separated (e.g. "st.truong.edu.vn"):
    # <student_code>@<domain> signs in as that student without linking first.
    google_student_domains: str = ""
    # A Google account with no match signs up as a new student (ADR 0005). Lecturers are still
    # created by an admin. Off = only existing accounts can sign in with Google.
    google_self_signup: bool = True

    # Times are stored in UTC and shown (reports, UI) in this zone.
    display_timezone: str = "Asia/Ho_Chi_Minh"
    # A timetable meeting can be started this long before its scheduled start (ADR 0004).
    schedule_open_early_minutes: int = 30

    # Rate limits: "<count>/<seconds>"
    rate_login_per_ip: str = "30/60"
    rate_upload_per_user: str = "120/600"
    # Face enrollment: per student, plus a loose per-IP cap (a whole class shares the school
    # Wi-Fi's public IP, so a tight per-IP limit would lock most of it out).
    rate_enroll_per_user: str = "10/3600"
    rate_enroll_per_ip: str = "300/3600"
    # A selfie job still pending after this long is given up, so the student can send again.
    enrollment_stale_minutes: int = 15

    @model_validator(mode="after")
    def _check_production(self) -> Self:
        if self.app_env == "production":
            secret = self.jwt_secret
            if len(secret) < 32 or secret.lower().startswith(_WEAK_SECRET_PREFIXES):
                raise ValueError(
                    "JWT_SECRET is too weak for production: use a random string of 32+ chars"
                )
            # Google is the only way to sign in (ADR 0006): without it nobody gets in.
            if not self.google_client_id:
                raise ValueError(
                    "GOOGLE_CLIENT_ID is required in production: sign-in is Google only"
                )
        ZoneInfo(self.display_timezone)  # fail fast on a typo
        return self

    @property
    def student_domains(self) -> set[str]:
        """Accepts "a.edu.vn, @b.edu.vn": a leading "@" is a common way to write a domain."""
        domains = (
            d.strip().lstrip("@").strip().lower() for d in self.google_student_domains.split(",")
        )
        return {d for d in domains if d}

    @property
    def tz(self) -> ZoneInfo:
        return ZoneInfo(self.display_timezone)


def parse_rate(spec: str) -> tuple[int, int]:
    count, seconds = spec.split("/", 1)
    return int(count), int(seconds)


@lru_cache
def get_settings() -> Settings:
    return Settings()
