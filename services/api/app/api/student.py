from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, File, Request, UploadFile
from sqlalchemy import delete, select

from app.core.config import get_settings
from app.core.deps import DB, StudentUser
from app.core.errors import bad_request, conflict, forbidden, not_found
from app.core.ratelimit import rate_limit
from app.models import (
    Appeal,
    AttendanceRecord,
    Class,
    ClassSession,
    Consent,
    Enrollment,
    FaceProfile,
    Student,
)
from app.queue import enqueue
from app.schemas import AppealIn, AppealOut, ConsentOut, EnrollmentResult, MyAttendanceRow
from app.services import recognition
from app.services.audit import audit
from app.services.uploads import read_image

router = APIRouter(prefix="/students/me", tags=["student"])

APPEAL_WINDOW_HOURS = 48


def _me(db: DB, user: StudentUser) -> Student:
    st = db.scalar(select(Student).where(Student.user_id == user.id))
    if st is None:
        raise not_found("Không tìm thấy hồ sơ sinh viên")
    return st


def _active_consent(db: DB, student_id: int) -> Consent | None:
    return db.scalar(
        select(Consent)
        .where(Consent.student_id == student_id, Consent.revoked_at.is_(None))
        .order_by(Consent.accepted_at.desc())
    )


@router.get("/consent", response_model=ConsentOut | None)
def get_consent(db: DB, user: StudentUser) -> Consent | None:
    return _active_consent(db, _me(db, user).id)


@router.post("/consent", response_model=ConsentOut, status_code=201)
def give_consent(db: DB, user: StudentUser) -> Consent:
    st = _me(db, user)
    existing = _active_consent(db, st.id)
    if existing:
        return existing
    c = Consent(student_id=st.id, version=get_settings().consent_version)
    db.add(c)
    audit(db, user.id, "consent", "student", st.id)
    db.commit()
    return c


@router.delete("/consent", status_code=204)
def revoke_consent(db: DB, user: StudentUser) -> None:
    """Revoking deletes all face data; attendance falls back to manual."""
    st = _me(db, user)
    c = _active_consent(db, st.id)
    if c:
        c.revoked_at = datetime.now(UTC)
    db.execute(delete(FaceProfile).where(FaceProfile.student_id == st.id))
    audit(db, user.id, "revoke_consent", "student", st.id)
    db.commit()


@router.post("/face-enrollment", response_model=EnrollmentResult)
async def enroll_face(
    request: Request,
    db: DB,
    user: StudentUser,
    files: Annotated[list[UploadFile], File()],
) -> EnrollmentResult:
    rate_limit(request, "enroll", limit=10, window_seconds=3600)
    s = get_settings()
    st = _me(db, user)
    if _active_consent(db, st.id) is None:
        raise forbidden("Cần đồng ý xử lý dữ liệu khuôn mặt trước khi đăng ký")
    if not (s.enrollment_min_photos <= len(files) <= s.enrollment_max_photos):
        raise bad_request(f"Cần từ {s.enrollment_min_photos} đến {s.enrollment_max_photos} ảnh")
    images = [(await read_image(f))[0] for f in files]
    saved, version, errors = recognition.enroll_faces(db, st.id, images)
    if errors:
        db.rollback()
        raise bad_request("; ".join(errors))
    audit(db, user.id, "enroll_face", "student", st.id, after={"profiles": saved})
    db.commit()
    # Look for this student among unknown faces of earlier rounds (late enrollment).
    enqueue(recognition.rematch_unknown_faces, st.id)
    return EnrollmentResult(profiles_saved=saved, model_version=version)


@router.get("/face-enrollment")
def enrollment_status(db: DB, user: StudentUser) -> dict[str, object]:
    st = _me(db, user)
    version = recognition.engine().model_version
    count = len(
        db.scalars(
            select(FaceProfile.id).where(
                FaceProfile.student_id == st.id, FaceProfile.model_version == version
            )
        ).all()
    )
    return {"enrolled": count > 0, "profiles": count}


@router.get("/attendance", response_model=list[MyAttendanceRow])
def my_attendance(db: DB, user: StudentUser) -> list[MyAttendanceRow]:
    st = _me(db, user)
    rows = db.execute(
        select(AttendanceRecord, ClassSession, Class)
        .join(ClassSession, ClassSession.id == AttendanceRecord.session_id)
        .join(Class, Class.id == ClassSession.class_id)
        .join(Enrollment, (Enrollment.class_id == Class.id) & (Enrollment.student_id == st.id))
        .where(AttendanceRecord.student_id == st.id)
        .order_by(ClassSession.started_at.desc())
    ).all()
    return [
        MyAttendanceRow(
            session_id=sess.id,
            class_id=cls.id,
            class_name=cls.name,
            started_at=sess.started_at,
            status=rec.status,
            check_in_at=rec.check_in_at,
        )
        for rec, sess, cls in rows
    ]


@router.post("/attendance/{session_id}/appeals", response_model=AppealOut, status_code=201)
def appeal(session_id: int, body: AppealIn, db: DB, user: StudentUser) -> Appeal:
    st = _me(db, user)
    sess = db.get(ClassSession, session_id)
    if sess is None:
        raise not_found("Không tìm thấy buổi học")
    enrolled = db.get(Enrollment, (sess.class_id, st.id))
    if enrolled is None:
        raise forbidden()
    ref = sess.closed_at or sess.started_at
    if (datetime.now(UTC) - ref).total_seconds() > APPEAL_WINDOW_HOURS * 3600:
        raise conflict(f"Đã quá {APPEAL_WINDOW_HOURS} giờ để khiếu nại")
    a = Appeal(session_id=session_id, student_id=st.id, reason=body.reason)
    db.add(a)
    audit(db, user.id, "appeal", "session", session_id)
    db.commit()
    return a
