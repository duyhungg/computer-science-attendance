import secrets
from datetime import UTC, date, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, File, Query, Request, UploadFile
from sqlalchemy import delete, func, select

from app.core import ratelimit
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
    EnrollmentJob,
    FaceProfile,
    Student,
)
from app.queue import ENROLLMENT_QUEUE, enqueue
from app.schemas import (
    AppealIn,
    AppealOut,
    ConsentOut,
    EnrollmentJobOut,
    EnrollmentStatus,
    MyAttendanceRow,
    MyMeetingOut,
)
from app.services import appeal_service, recognition, schedule_service
from app.services.audit import audit
from app.services.uploads import read_image
from app.storage import get_storage

router = APIRouter(prefix="/students/me", tags=["student"])

APPEAL_WINDOW_HOURS = 48
MAX_TIMETABLE_DAYS = 190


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
    # Selfies still waiting for the worker are deleted too; the job then fails.
    _fail_pending_jobs(db, st.id, "Đã rút đồng ý")
    audit(db, user.id, "revoke_consent", "student", st.id)
    db.commit()


def _fail_pending_jobs(
    db: DB, student_id: int, message: str, *, before: datetime | None = None
) -> None:
    """Give up pending selfie jobs (all, or those created before `before`): their selfies are
    deleted now and the worker skips them."""
    q = select(EnrollmentJob).where(
        EnrollmentJob.student_id == student_id, EnrollmentJob.status == "pending"
    )
    if before is not None:
        q = q.where(EnrollmentJob.created_at < before)
    storage = get_storage()
    for job in db.scalars(q):
        for key in job.storage_keys:
            storage.delete(key)
        job.storage_keys = []
        job.status = "failed"
        job.message = message
        job.finished_at = datetime.now(UTC)


def _stale_before() -> datetime:
    return datetime.now(UTC) - timedelta(minutes=get_settings().enrollment_stale_minutes)


@router.post("/face-enrollment", response_model=EnrollmentJobOut, status_code=202)
async def enroll_face(
    request: Request,
    db: DB,
    user: StudentUser,
    files: Annotated[list[UploadFile], File()],
) -> EnrollmentJob:
    """Queue the selfies for the worker; poll GET /face-enrollment for the result."""
    s = get_settings()
    # Per student, so classmates on the same school Wi-Fi (one public IP) do not block each other.
    ratelimit.check("enroll-ip", ratelimit.client_ip(request), s.rate_enroll_per_ip)
    st = _me(db, user)
    if _active_consent(db, st.id) is None:
        raise forbidden("Cần đồng ý xử lý dữ liệu khuôn mặt trước khi đăng ký")
    # One job in the queue per student: sending again while waiting only makes the queue longer.
    stale = _stale_before()
    waiting = db.scalar(
        select(EnrollmentJob.id).where(
            EnrollmentJob.student_id == st.id,
            EnrollmentJob.status == "pending",
            EnrollmentJob.created_at >= stale,
        )
    )
    if waiting is not None:
        raise conflict("Ảnh bạn gửi trước đó đang được xử lý, vui lòng chờ kết quả")
    ratelimit.check("enroll-user", str(user.id), s.rate_enroll_per_user)
    _fail_pending_jobs(db, st.id, "Quá thời gian chờ xử lý, vui lòng gửi lại", before=stale)
    if not (s.enrollment_min_photos <= len(files) <= s.enrollment_max_photos):
        raise bad_request(f"Cần từ {s.enrollment_min_photos} đến {s.enrollment_max_photos} ảnh")
    images = [await read_image(f) for f in files]
    job = EnrollmentJob(student_id=st.id, status="pending", storage_keys=[])
    db.add(job)
    db.flush()
    storage = get_storage()
    keys = []
    for i, (data, ctype) in enumerate(images):
        key = f"enrollment/{st.id}/{job.id}-{i}-{secrets.token_hex(4)}"
        storage.put(key, data, ctype)
        keys.append(key)
    job.storage_keys = keys
    audit(db, user.id, "enroll_face", "student", st.id, after={"job": job.id})
    db.commit()
    enqueue(recognition.process_enrollment, job.id, queue=ENROLLMENT_QUEUE)
    db.refresh(job)
    return job


@router.get("/face-enrollment", response_model=EnrollmentStatus)
def enrollment_status(db: DB, user: StudentUser) -> EnrollmentStatus:
    st = _me(db, user)
    count = len(
        db.scalars(
            select(FaceProfile.id).where(
                FaceProfile.student_id == st.id,
                FaceProfile.model_version == recognition.model_version(),
            )
        ).all()
    )
    last = db.scalar(
        select(EnrollmentJob)
        .where(EnrollmentJob.student_id == st.id)
        .order_by(EnrollmentJob.id.desc())
    )
    ahead = None
    if last is not None and last.status == "pending":
        # Selfie jobs are taken oldest first: everyone's pending job sent before this one.
        ahead = db.scalar(
            select(func.count(EnrollmentJob.id)).where(
                EnrollmentJob.status == "pending",
                EnrollmentJob.id < last.id,
                EnrollmentJob.created_at >= _stale_before(),
            )
        )
    return EnrollmentStatus(
        enrolled=count > 0,
        profiles=count,
        last_job=EnrollmentJobOut.model_validate(last) if last else None,
        queue_ahead=ahead,
    )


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


@router.get("/timetable", response_model=list[MyMeetingOut])
def my_timetable(
    db: DB,
    user: StudentUser,
    start: Annotated[date | None, Query(alias="from")] = None,
    end: Annotated[date | None, Query(alias="to")] = None,
) -> list[MyMeetingOut]:
    """My meetings across all my classes in a range of local dates (default: this week)."""
    today = schedule_service.local_today()
    first = start or today - timedelta(days=today.weekday())
    last = end or first + timedelta(days=6)
    if last < first or (last - first).days > MAX_TIMETABLE_DAYS:
        raise bad_request("Khoảng ngày không hợp lệ")
    return schedule_service.student_timetable(db, _me(db, user), first, last)


@router.get("/appeals", response_model=list[AppealOut])
def my_appeals(db: DB, user: StudentUser) -> list[Appeal]:
    """My appeals with the lecturer's answer."""
    return appeal_service.my_appeals(db, _me(db, user))


@router.post("/attendance/{session_id}/appeals", response_model=AppealOut, status_code=201)
def appeal(session_id: int, body: AppealIn, request: Request, db: DB, user: StudentUser) -> Appeal:
    rate_limit(request, "appeal", limit=20, window_seconds=3600)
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
    pending = db.scalar(
        select(Appeal.id).where(
            Appeal.session_id == session_id,
            Appeal.student_id == st.id,
            Appeal.status == "pending",
        )
    )
    if pending is not None:
        raise conflict("Bạn đã có một khiếu nại đang chờ xử lý cho buổi này")
    a = Appeal(session_id=session_id, student_id=st.id, reason=body.reason)
    db.add(a)
    audit(db, user.id, "appeal", "session", session_id)
    db.commit()
    return a
