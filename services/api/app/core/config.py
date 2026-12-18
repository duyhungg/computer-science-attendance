from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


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
    match_threshold_low: float = 0.40
    min_face_quality: float = 0.5
    enrollment_min_photos: int = 3
    enrollment_max_photos: int = 5
    max_confirmed_profiles: int = 10

    max_upload_mb: int = 10
    retention_days_after_semester: int = 30
    cors_origins: str = "http://localhost:3000"
    consent_version: str = "2026-01"
    # Imported students get the login email "<student_code>@<domain>"; they can also log in with
    # the bare student code.
    student_email_domain: str = "students.local"


@lru_cache
def get_settings() -> Settings:
    return Settings()
