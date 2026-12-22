"""Integration test setup: real Postgres (pgvector), inline queue, fake face engine.

Set TEST_DATABASE_URL to point at an empty database with the `vector` extension available.
"""

import io
import os
import tempfile
from collections.abc import Iterator

import pytest

os.environ.setdefault(
    "TEST_DATABASE_URL", "postgresql+psycopg://postgres:postgres@localhost:5432/attendance_test"
)
os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]
os.environ["QUEUE_BACKEND"] = "sync"
os.environ["FACE_ENGINE"] = "fake"
os.environ["STORAGE_BACKEND"] = "local"
os.environ["STORAGE_LOCAL_DIR"] = tempfile.mkdtemp(prefix="attendance-test-")
os.environ["JWT_SECRET"] = "test-secret-that-is-at-least-32-bytes-long"
os.environ["MATCH_THRESHOLD_HIGH"] = "0.9"
os.environ["MATCH_THRESHOLD_LOW"] = "0.6"
os.environ["MATCH_MIN_GAP"] = "0"  # tested on its own in test_gap_rule.py

from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402
from sqlalchemy import or_, select, text  # noqa: E402

from alembic import command  # noqa: E402
from app.core import ratelimit  # noqa: E402
from app.core.db import Base, get_engine, get_sessionmaker  # noqa: E402
from app.core.security import create_token  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Role, Student, User  # noqa: E402

HERE = os.path.dirname(os.path.dirname(__file__))


@pytest.fixture(scope="session", autouse=True)
def migrated_db() -> Iterator[None]:
    with get_engine().begin() as conn:
        conn.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"))
    cfg = Config(os.path.join(HERE, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(HERE, "alembic"))
    command.upgrade(cfg, "head")
    yield


@pytest.fixture(autouse=True)
def clean_tables() -> Iterator[None]:
    yield
    names = ", ".join(t.name for t in Base.metadata.sorted_tables)
    with get_engine().begin() as conn:
        conn.execute(text(f"TRUNCATE {names} RESTART IDENTITY CASCADE"))
    ratelimit._memory.clear()


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


@pytest.fixture
def admin_headers(client: TestClient) -> dict[str, str]:
    db = get_sessionmaker()()
    db.add(
        User(
            email="admin@school.edu",
            full_name="Admin",
            role=Role.ADMIN,
        )
    )
    db.commit()
    db.close()
    return login(client, "admin@school.edu")


def tokens(who: str) -> dict[str, str]:
    """The access and refresh tokens Google sign-in would hand out to this account (by email
    or student code): sign-in itself is tested in test_google_login with a faked Google."""
    db = get_sessionmaker()()
    user = db.scalar(
        select(User)
        .outerjoin(Student)
        .where(or_(User.email == who.lower(), Student.student_code == who))
    )
    assert user is not None, who
    pair = {
        "access_token": create_token(user.id, user.role, "access"),
        "refresh_token": create_token(user.id, user.role, "refresh", user.token_version),
    }
    db.close()
    return pair


def login(client: TestClient, who: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {tokens(who)['access_token']}"}


def png(colours: list[tuple[int, int, int]], stripe: int = 20) -> bytes:
    """Fake 'class photo': each coloured stripe is one face (see FakeEngine)."""
    w = max(1, len(colours)) * (stripe + 10) + 10
    img = Image.new("RGB", (w, 40), (255, 255, 255))
    x = 10
    for c in colours:
        for xx in range(x, x + stripe):
            for y in range(40):
                img.putpixel((xx, y), c)
        x += stripe + 10
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
