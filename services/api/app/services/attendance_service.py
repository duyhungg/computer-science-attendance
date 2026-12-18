from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.attendance import (
    AttendanceStatus,
    RoundInfo,
    Sighting,
    compute_session_attendance,
)
from app.models import (
    AttendanceRecord,
    AttendanceRound,
    Class,
    ClassSession,
    Enrollment,
    FaceProfile,
    RoundMark,
    RoundStatus,
    Student,
)


def roster(db: Session, class_id: int) -> list[Student]:
    return list(
        db.scalars(
            select(Student)
            .join(Enrollment, Enrollment.student_id == Student.id)
            .where(Enrollment.class_id == class_id)
            .order_by(Student.student_code)
        )
    )


def students_with_face(db: Session, student_ids: list[int], model_version: str) -> set[int]:
    if not student_ids:
        return set()
    return set(
        db.scalars(
            select(FaceProfile.student_id)
            .where(FaceProfile.student_id.in_(student_ids))
            .where(FaceProfile.model_version == model_version)
            .distinct()
        )
    )


def recompute(db: Session, session_id: int) -> None:
    """Rebuild attendance_records of a session from confirmed rounds + overrides."""
    sess = db.get(ClassSession, session_id)
    assert sess is not None
    cls = db.get(Class, sess.class_id)
    assert cls is not None
    students = [s.id for s in roster(db, sess.class_id)]
    rounds = [
        r
        for r in db.scalars(select(AttendanceRound).where(AttendanceRound.session_id == session_id))
        if r.status == RoundStatus.CONFIRMED
    ]
    marks = db.scalars(
        select(RoundMark).where(
            RoundMark.round_id.in_([r.id for r in rounds] or [-1]), RoundMark.seen.is_(True)
        )
    )
    existing = {
        rec.student_id: rec
        for rec in db.scalars(
            select(AttendanceRecord).where(AttendanceRecord.session_id == session_id)
        )
    }
    overrides = {
        sid: AttendanceStatus(rec.override_status)
        for sid, rec in existing.items()
        if rec.override_status
    }
    results = compute_session_attendance(
        students,
        [RoundInfo(r.id, r.round_no, r.taken_at) for r in rounds],
        [Sighting(m.round_id, m.student_id) for m in marks],
        sess.started_at,
        sess.late_after_minutes,
        overrides,
        cls.detect_left_early,
    )
    for sid, res in results.items():
        rec = existing.get(sid)
        if rec is None:
            rec = AttendanceRecord(session_id=session_id, student_id=sid)
            db.add(rec)
        rec.status = res.status
        rec.first_seen_round_id = res.first_seen_round_id
        rec.check_in_at = res.check_in_at


def utcnow() -> datetime:
    return datetime.now(UTC)
