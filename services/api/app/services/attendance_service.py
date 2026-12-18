from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.attendance import (
    AttendanceStatus,
    RoundInfo,
    Sighting,
    StudentResult,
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
    SessionStatus,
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


def _compute(
    db: Session, sess: ClassSession, cls: Class, student_ids: list[int]
) -> tuple[dict[int, StudentResult], dict[int, AttendanceRecord]]:
    rounds = [
        r
        for r in db.scalars(select(AttendanceRound).where(AttendanceRound.session_id == sess.id))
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
            select(AttendanceRecord).where(AttendanceRecord.session_id == sess.id)
        )
    }
    overrides = {
        sid: AttendanceStatus(rec.override_status)
        for sid, rec in existing.items()
        if rec.override_status
    }
    results = compute_session_attendance(
        student_ids,
        [RoundInfo(r.id, r.round_no, r.taken_at) for r in rounds],
        [Sighting(m.round_id, m.student_id) for m in marks],
        sess.started_at,
        sess.late_after_minutes,
        overrides,
        cls.detect_left_early,
    )
    return results, existing


def recompute(db: Session, session_id: int) -> None:
    """Rebuild attendance_records of a session from confirmed rounds + overrides.

    Call it after every change to rounds, marks or overrides. Once the session is closed
    its set of students is frozen: students enrolled later get no record for it.
    """
    sess = db.get(ClassSession, session_id)
    assert sess is not None
    cls = db.get(Class, sess.class_id)
    assert cls is not None
    student_ids = [s.id for s in roster(db, sess.class_id)]
    results, existing = _compute(db, sess, cls, student_ids)
    for sid, res in results.items():
        rec = existing.get(sid)
        if rec is None:
            if sess.status == SessionStatus.CLOSED:
                continue
            rec = AttendanceRecord(session_id=session_id, student_id=sid)
            db.add(rec)
        rec.status = res.status
        rec.first_seen_round_id = res.first_seen_round_id
        rec.check_in_at = res.check_in_at


@dataclass(frozen=True)
class RowData:
    student: Student
    status: str
    first_seen_round_id: int | None
    check_in_at: datetime | None
    overridden: bool
    note: str | None


def attendance_rows(db: Session, sess: ClassSession) -> list[RowData]:
    """Current attendance of a session, without writing anything.

    Closed sessions show what was stored at close time; open ones are computed live.
    """
    cls = db.get(Class, sess.class_id)
    assert cls is not None
    students = roster(db, sess.class_id)
    if sess.status == SessionStatus.CLOSED:
        stored = {
            rec.student_id: rec
            for rec in db.scalars(
                select(AttendanceRecord).where(AttendanceRecord.session_id == sess.id)
            )
        }
        return [
            RowData(
                st,
                rec.status,
                rec.first_seen_round_id,
                rec.check_in_at,
                rec.override_status is not None,
                rec.note,
            )
            for st in students
            if (rec := stored.get(st.id)) is not None
        ]
    results, existing = _compute(db, sess, cls, [st.id for st in students])
    rows = []
    for st in students:
        res = results[st.id]
        rec = existing.get(st.id)
        rows.append(
            RowData(
                st,
                res.status,
                res.first_seen_round_id,
                res.check_in_at,
                res.overridden,
                rec.note if rec else None,
            )
        )
    return rows


def utcnow() -> datetime:
    return datetime.now(UTC)
