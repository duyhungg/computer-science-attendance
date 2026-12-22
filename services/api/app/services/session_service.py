"""Sessions, rounds, photos and late re-match suggestions.

Route handlers in app/api/lecturer.py check nothing themselves: they call `access.*` to
get an authorised object, then one function here. Every change goes to audit_logs.
"""

from __future__ import annotations

import io
from dataclasses import dataclass
from datetime import UTC, date, datetime

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import bad_request, conflict, not_found
from app.models import (
    AttendanceRecord,
    AttendanceRound,
    Class,
    ClassSchedule,
    ClassSession,
    Detection,
    FaceProfile,
    MatchSuggestion,
    Role,
    RoundMark,
    RoundStatus,
    SessionPhoto,
    SessionStatus,
    SuggestionStatus,
    User,
)
from app.services import attendance_service, recognition, schedule_service
from app.services.audit import audit
from app.services.photo_images import face_sheet
from app.storage import get_storage
from face_ai import Decision

# ---------------- sessions


def open_session(
    db: Session,
    user: User,
    cls: Class,
    late_after_minutes: int | None,
    schedule_id: int | None = None,
    occurrence_date: date | None = None,
) -> ClassSession:
    """Start an ad-hoc session now, or a timetable meeting (ADR 0004).

    A timetable meeting starts at its scheduled time whenever the lecturer presses start, so
    the late grace period counts from the timetable, and it can be opened only once.
    """
    sess = ClassSession(
        class_id=cls.id,
        late_after_minutes=late_after_minutes
        if late_after_minutes is not None
        else cls.late_after_minutes,
        started_at=schedule_service.now(),
        status=SessionStatus.OPEN,
    )
    if (schedule_id is None) != (occurrence_date is None):
        raise bad_request("Cần cả lịch học và ngày của buổi")
    if schedule_id is not None and occurrence_date is not None:
        sched = db.get(ClassSchedule, schedule_id)
        if sched is None or sched.class_id != cls.id:
            raise not_found("Không tìm thấy lịch học")
        occ = schedule_service.meeting(db, sched, occurrence_date)
        if occ is None:
            raise bad_request("Ngày này không có buổi học theo lịch")
        if occ.cancelled:
            raise conflict("Buổi này đã được đánh dấu nghỉ")
        existing = db.scalar(
            select(ClassSession.id).where(
                ClassSession.schedule_id == sched.id,
                ClassSession.occurrence_date == occurrence_date,
            )
        )
        if existing is not None:
            raise conflict("Buổi này đã được mở rồi")
        early = schedule_service.open_early()
        if not (occ.start - early <= schedule_service.now() <= occ.end):
            minutes = int(early.total_seconds() // 60)
            raise bad_request(
                f"Chỉ bắt đầu được buổi theo lịch từ {minutes} phút trước giờ học đến hết giờ; "
                "ngoài khung này hãy mở buổi đột xuất"
            )
        sess.started_at = occ.start
        sess.scheduled_end = occ.end
        sess.room = occ.room
        sess.schedule_id = sched.id
        sess.occurrence_date = occurrence_date
    db.add(sess)
    try:
        db.flush()
    except IntegrityError as exc:  # the same meeting opened twice at once
        db.rollback()
        raise conflict("Buổi này đã được mở rồi") from exc
    audit(
        db,
        user.id,
        "open",
        "session",
        sess.id,
        after={"schedule_id": sess.schedule_id, "occurrence_date": str(occurrence_date)}
        if sess.schedule_id
        else None,
    )
    db.commit()
    db.refresh(sess)
    return sess


def close_session(db: Session, user: User, sess: ClassSession) -> ClassSession:
    if sess.status == SessionStatus.CLOSED:
        return sess
    unconfirmed = [r.round_no for r in sess.rounds if r.status != RoundStatus.CONFIRMED]
    if unconfirmed:
        raise conflict(f"Còn lượt chưa xác nhận: {unconfirmed}")
    attendance_service.recompute(db, sess.id)
    sess.status = SessionStatus.CLOSED
    sess.closed_at = datetime.now(UTC)
    audit(db, user.id, "close", "session", sess.id)
    db.commit()
    return sess


@dataclass(frozen=True)
class OverrideItem:
    student_id: int
    status: str | None
    note: str | None


def override_attendance(
    db: Session, user: User, sess: ClassSession, items: list[OverrideItem]
) -> None:
    """Lecturer's manual status. It always wins over the computed one (CLAUDE.md §4)."""
    if sess.status == SessionStatus.CLOSED and user.role != Role.ADMIN:
        raise conflict("Buổi học đã chốt; chỉ sửa được qua khiếu nại")
    attendance_service.recompute(db, sess.id)
    db.flush()
    roster_ids = {s.id for s in attendance_service.roster(db, sess.class_id)}
    for item in items:
        if item.student_id not in roster_ids:
            raise bad_request(f"Sinh viên {item.student_id} không thuộc lớp")
        rec = db.get(AttendanceRecord, (sess.id, item.student_id))
        if rec is None:  # enrolled after the session was closed
            raise bad_request(f"Sinh viên {item.student_id} không có trong buổi này")
        before = {"status": rec.status, "override": rec.override_status, "note": rec.note}
        rec.override_status = item.status
        rec.overridden_by = user.id if item.status else None
        if item.note is not None:
            rec.note = item.note
        audit(
            db,
            user.id,
            "override",
            "attendance",
            f"{sess.id}:{item.student_id}",
            before=before,
            after={"override": item.status, "note": rec.note},
        )
    db.flush()
    attendance_service.recompute(db, sess.id)
    db.commit()


# ---------------- rounds


def open_round(db: Session, user: User, sess: ClassSession) -> AttendanceRound:
    # Lock the session row so two taps on "new round" cannot both pick the same round_no.
    db.refresh(sess, with_for_update=True)
    if sess.status == SessionStatus.CLOSED:
        raise conflict("Buổi học đã chốt, không mở thêm lượt")
    next_no = (
        db.scalar(
            select(func.max(AttendanceRound.round_no)).where(AttendanceRound.session_id == sess.id)
        )
        or 0
    ) + 1
    rnd = AttendanceRound(
        session_id=sess.id,
        round_no=next_no,
        taken_at=datetime.now(UTC),
        status=RoundStatus.PROCESSING,
    )
    db.add(rnd)
    db.flush()
    audit(db, user.id, "open", "round", rnd.id, after={"round_no": next_no})
    db.commit()
    return rnd


def _to_jpeg(data: bytes) -> bytes:
    """HEIC from iPhones cannot be shown by most browsers: keep a JPEG copy instead."""
    from face_ai.engine import load_image

    buf = io.BytesIO()
    load_image(data).save(buf, format="JPEG", quality=90)
    return buf.getvalue()


def add_photo(
    db: Session,
    rnd: AttendanceRound,
    sess: ClassSession,
    cls: Class,
    data: bytes,
    content_type: str,
) -> SessionPhoto:
    if content_type == "image/heic":
        try:
            data, content_type = _to_jpeg(data), "image/jpeg"
        except Exception as exc:
            raise bad_request("Không đọc được ảnh HEIC") from exc
    # Lock the round and read it again: a worker may have moved it to "review", or the lecturer
    # confirmed it, since this request started.
    db.refresh(rnd, with_for_update=True)
    if rnd.status == RoundStatus.CONFIRMED or sess.status == SessionStatus.CLOSED:
        raise conflict("Lượt này đã xác nhận")
    photo = SessionPhoto(round_id=rnd.id, expires_at=recognition.expiry_for(cls))
    db.add(photo)
    db.flush()
    key = f"sessions/{sess.id}/rounds/{rnd.id}/{photo.id}"
    get_storage().put(key, data, content_type)
    photo.storage_key = key
    rnd.status = RoundStatus.PROCESSING
    db.commit()
    db.refresh(photo)
    return photo


def photo_face_sheet(db: Session, photo: SessionPhoto) -> bytes:
    from face_ai.engine import load_image

    assert photo.storage_key is not None
    img = load_image(get_storage().get(photo.storage_key))
    # Boxes are in the pixels the photo had when it was analysed; older ones were shrunk first.
    scale = img.width / (photo.width or img.width)
    boxes = db.scalars(
        select(Detection.bbox).where(Detection.photo_id == photo.id).order_by(Detection.id)
    )
    return face_sheet(img, [[v * scale for v in b] for b in boxes])


@dataclass(frozen=True)
class RoundView:
    photos: list[SessionPhoto]
    detections: list[Detection]
    proposed: list[int]
    review: list[int]
    previously_seen: list[int]


def round_view(db: Session, rnd: AttendanceRound, sess: ClassSession) -> RoundView:
    photos = list(db.scalars(select(SessionPhoto).where(SessionPhoto.round_id == rnd.id)))
    detections = list(
        db.scalars(
            select(Detection)
            .where(Detection.photo_id.in_([p.id for p in photos] or [-1]))
            .order_by(Detection.photo_id, Detection.id)
        )
    )
    earlier_rounds = [
        r.id for r in sess.rounds if r.round_no < rnd.round_no and r.status == RoundStatus.CONFIRMED
    ]
    previously_seen = sorted(
        set(
            db.scalars(
                select(RoundMark.student_id).where(
                    RoundMark.round_id.in_(earlier_rounds or [-1]), RoundMark.seen.is_(True)
                )
            )
        )
    )
    if rnd.status == RoundStatus.CONFIRMED:
        proposed = sorted(
            db.scalars(
                select(RoundMark.student_id).where(
                    RoundMark.round_id == rnd.id, RoundMark.seen.is_(True)
                )
            )
        )
        review: list[int] = []
    else:
        proposed = sorted(
            {
                d.matched_student_id
                for d in detections
                if d.decision == Decision.MATCHED and d.matched_student_id
            }
        )
        review = sorted(
            {
                d.matched_student_id
                for d in detections
                if d.decision == Decision.REVIEW and d.matched_student_id
            }
            - set(proposed)
        )
    return RoundView(photos, detections, proposed, review, previously_seen)


def confirm_round(
    db: Session,
    user: User,
    rnd: AttendanceRound,
    sess: ClassSession,
    cls: Class,
    present_ids: set[int],
    faces: dict[int, int | None] | None = None,
) -> AttendanceRound:
    """Record who the lecturer says was there.

    faces: what the lecturer said about single faces, by detection id: the student it is, or
    None when it is not the student the AI proposed.
    """
    faces = faces or {}
    db.refresh(rnd, with_for_update=True)  # a photo may be arriving at this very moment
    if sess.status == SessionStatus.CLOSED:
        raise conflict("Buổi học đã chốt")
    if rnd.status == RoundStatus.PROCESSING:
        raise conflict("Ảnh của lượt này đang được xử lý")
    roster_ids = {s.id for s in attendance_service.roster(db, cls.id)}
    if not present_ids <= roster_ids:
        raise bad_request("Có sinh viên không thuộc lớp")

    detections = list(
        db.scalars(
            select(Detection)
            .join(SessionPhoto, SessionPhoto.id == Detection.photo_id)
            .where(SessionPhoto.round_id == rnd.id)
        )
    )
    named = [sid for sid in faces.values() if sid is not None]
    if not faces.keys() <= {d.id for d in detections}:
        raise bad_request("Khuôn mặt không thuộc lượt này")
    if len(named) != len(set(named)) or not set(named) <= present_ids:
        raise bad_request("Mỗi khuôn mặt chỉ gán được cho một sinh viên có mặt")
    for d in detections:
        if d.id in faces:
            d.matched_student_id = faces[d.id]
            d.decision = Decision.UNKNOWN if faces[d.id] is None else Decision.MATCHED
    by_student = {
        d.matched_student_id: d
        # A face the lecturer named comes last, so it wins over the AI's pick.
        for d in sorted(detections, key=lambda d: d.id in faces)
        if d.matched_student_id and d.decision in (Decision.MATCHED, Decision.REVIEW)
    }
    consenting = recognition.consenting_students(db, list(roster_ids))
    limit = get_settings().max_confirmed_profiles
    for sid in roster_ids:
        det = by_student.get(sid)
        seen = sid in present_ids
        by_ai = det is not None and det.decision == Decision.MATCHED and det.id not in faces
        method = "ai" if by_ai and seen else "manual"
        mark = db.get(RoundMark, (rnd.id, sid))
        if mark is None:
            mark = RoundMark(round_id=rnd.id, student_id=sid, seen=seen, method=method)
            db.add(mark)
        mark.seen, mark.method = seen, method
        mark.detection_id = det.id if det is not None and seen else None
        mark.confirmed_by = user.id
        # A face the lecturer confirmed in "review" improves the student's profile, but
        # only while the student still consents (they may have revoked since the photo).
        # Automatic matches never do, even weak ones accepted by the gap rule: nobody looked
        # at them one by one, and a wrong one would spoil the profile for good. Nor do faces the
        # AI did not recognise and the lecturer named: they are the hardest ones, and adding
        # them caused wrong names in eval (ADR 0008).
        if (
            det is not None
            and seen
            and det.decision == Decision.REVIEW
            and det.embedding is not None
            and sid in consenting
        ):
            _add_confirmed_profile(db, sid, det, limit)
    for d in detections:
        if d.matched_student_id in present_ids:
            if d.decision == Decision.REVIEW:
                d.decision = Decision.MATCHED
            d.embedding = None  # identified: no need to keep the embedding
        elif d.decision in (Decision.MATCHED, Decision.REVIEW, Decision.DUPLICATE):
            d.decision = Decision.UNKNOWN  # lecturer rejected the match; keep for late re-match
            d.matched_student_id = None
    rnd.status = RoundStatus.CONFIRMED
    db.flush()
    attendance_service.recompute(db, sess.id)
    after: dict[str, object] = {"present": sorted(present_ids)}
    if faces:
        after["faces"] = [{"detection": k, "student": v} for k, v in sorted(faces.items())]
    audit(db, user.id, "confirm", "round", rnd.id, after=after)
    db.commit()
    return rnd


def _add_confirmed_profile(db: Session, student_id: int, det: Detection, limit: int) -> None:
    count = db.scalar(
        select(func.count()).where(
            FaceProfile.student_id == student_id, FaceProfile.source == "confirmed"
        )
    )
    if (count or 0) >= limit:
        return
    db.add(
        FaceProfile(
            student_id=student_id,
            embedding=list(det.embedding or []),
            source="confirmed",
            quality=det.quality,
            model_version=det.model_version,
        )
    )


# ---------------- late re-match suggestions


def decide_suggestion(
    db: Session,
    user: User,
    sug: MatchSuggestion,
    rnd: AttendanceRound,
    sess: ClassSession,
    accept: bool,
) -> MatchSuggestion:
    """Approve or reject a late re-match. Allowed on closed sessions too: see ADR 0002."""
    if sug.status != SuggestionStatus.PENDING:
        raise conflict("Đề xuất đã được xử lý")
    sug.status = SuggestionStatus.ACCEPTED if accept else SuggestionStatus.REJECTED
    sug.decided_by = user.id
    before = None
    if accept:
        rec = db.get(AttendanceRecord, (sess.id, sug.student_id))
        before = {"status": rec.status} if rec else None
        mark = db.get(RoundMark, (rnd.id, sug.student_id))
        if mark is None:
            mark = RoundMark(
                round_id=rnd.id, student_id=sug.student_id, seen=True, method="rematch"
            )
            db.add(mark)
        mark.seen = True
        mark.method = "rematch"
        mark.detection_id = sug.detection_id
        mark.confirmed_by = user.id
        det = db.get(Detection, sug.detection_id)
        if det is not None:
            det.matched_student_id = sug.student_id
            det.decision = Decision.MATCHED
            det.embedding = None
        db.flush()
        attendance_service.recompute(db, sess.id)
        db.flush()
    after: dict[str, object] = {"accept": accept, "student_id": sug.student_id}
    if accept and (rec := db.get(AttendanceRecord, (sess.id, sug.student_id))) is not None:
        after["status"] = rec.status
    audit(db, user.id, "suggestion", "match_suggestion", sug.id, before=before, after=after)
    db.commit()
    return sug
