from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app.api import admin, auth, join, lecturer, schedule, student
from app.core.config import get_settings
from app.core.db import get_engine


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(title="Attendance API", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[o.strip() for o in s.cors_origins.split(",") if o.strip()],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    api = APIRouter(prefix="/api/v1")
    api.include_router(auth.router)
    api.include_router(admin.router)
    api.include_router(lecturer.router)
    api.include_router(schedule.router)
    api.include_router(student.router)
    api.include_router(join.router)
    app.include_router(api)

    @app.get("/healthz", tags=["ops"])
    def healthz() -> dict[str, str]:
        with get_engine().connect() as conn:
            conn.execute(text("select 1"))
        return {"status": "ok"}

    return app


app = create_app()
