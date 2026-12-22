"""Face pipeline glue between the database and face_ai. Runs in the worker."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import numpy as np
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.models import (
    AttendanceRound,
    Class,
    ClassSession,
    Consent,
    Detection,
    Enrollment,
    EnrollmentJob,
    FaceProfile,
    MatchSuggestion,
    PhotoStatus,
    RoundMark,
    RoundStatus,
    SessionPhoto,
    SuggestionStatus,
)
from app.queue import BACKGROUND_QUEUE, enqueue
from app.services.photo_images import preview_jpeg, preview_key, stored_keys
from app.storage import Storage, get_storage
from face_ai import (
    Decision,
    MatchThresholds,
    get_engine,
    match_faces,
    model_version_for,
    score_against,
)
from face_ai.engine import FaceEngine, load_image


def thresholds() -> MatchThresholds:
    s = get_settings()
    return MatchThresholds(
        high=s.match_threshold_high,
        low=s.match_threshold_low,
        min_quality=s.min_face_quality,
        gap_score=s.match_gap_score,
        min_gap=s.match_min_gap,
    )


def engine() -> FaceEngine:
    """Load the face model. Only the worker should call this (it costs ~700 MB RAM)."""
    return get_engine(get_settings().face_engine)


def model_version() -> str:
    """Current model version, without loading the model (safe in the API process)."""
    return model_version_for(get_settings().face_engine)


def expiry_for(cls: Class) -> datetime:
    end = datetime.combine(cls.semester_end, datetime.min.time(), tzinfo=UTC)
    return end + timedelta(days=get_settings().retention_days_after_semester + 1)


def consenting_students(db: Session, student_ids: list[int]) -> set[int]:
    if not student_ids:
        return set()
    return set(
        db.scalars(
            select(Consent.student_id).where(
                Consent.student_id.in_(student_ids), Consent.revoked_at.is_(None)
            )
        )
    )


def class_gallery(db: Session, class_id: int, model_version: str) -> dict[int, np.ndarray]:
    student_ids = list(
        db.scalars(select(Enrollment.student_id).where(Enrollment.class_id == class_id))
    )
    allowed = consenting_students(db, student_ids)
    gallery: dict[int, list[np.ndarray]] = {}
    for p in db.scalars(
        select(FaceProfile).where(
            FaceProfile.student_id.in_(list(allowed) or [-1]),
            FaceProfile.model_version == model_version,
        )
    ):
        gallery.setdefault(p.student_id, []).append(np.asarray(p.embedding, dtype=np.float32))
    return {sid: np.stack(v) for sid, v in gallery.items()}


def process_round(round_id: int) -> None:
    """Detect faces in new photos of a round, then (re)match all faces of the round.

    Photos are taken one at a time, each in its own transaction that locks that photo only.
    Detection takes seconds, and a lock on the round for that long would block every upload to
    it. Jobs of the same round share its photos, so several workers finish a round sooner.

    If anything outside detection itself fails (database, model), the round's pending
    photos are marked failed and the round goes to review, so the lecturer is never left
    waiting on a round stuck in "processing"; the error is re-raised for the queue log.
    """
    db = get_sessionmaker()()
    try:
        rnd = db.get(AttendanceRound, round_id)
        if rnd is None or rnd.status == RoundStatus.CONFIRMED:
            return
        eng = engine()
        photo = _claim_photo(db, round_id)
        while True:
            if photo is not None:
                _detect_faces(db, eng, photo)
            _match_round(db, round_id, eng.model_version)
            db.commit()
            photo = _claim_photo(db, round_id)
            if photo is None:
                break
    except Exception:
        db.rollback()
        _mark_round_failed(db, round_id)
        raise
    finally:
        db.close()


def _claim_photo(db: Session, round_id: int) -> SessionPhoto | None:
    """Lock the next pending photo that no other worker is on. If this worker dies, the lock
    goes with its connection and the photo is still pending."""
    db.expire_all()  # other workers may have changed what this session read before
    return db.scalar(
        select(SessionPhoto)
        .where(SessionPhoto.round_id == round_id, SessionPhoto.status == PhotoStatus.PENDING)
        .order_by(SessionPhoto.id)
        .limit(1)
        .with_for_update(skip_locked=True)
    )


def _lock_round(db: Session, round_id: int) -> AttendanceRound | None:
    return db.get(AttendanceRound, round_id, with_for_update=True, populate_existing=True)


def _has_pending(db: Session, round_id: int) -> bool:
    return (
        db.scalar(
            select(SessionPhoto.id)
            .where(SessionPhoto.round_id == round_id, SessionPhoto.status == PhotoStatus.PENDING)
            .limit(1)
        )
        is not None
    )


def _mark_round_failed(db: Session, round_id: int) -> None:
    rnd = _lock_round(db, round_id)
    if rnd is None or rnd.status == RoundStatus.CONFIRMED:
        db.rollback()
        return
    # Photos another worker is on are left to it: it finishes the round.
    for photo in db.scalars(
        select(SessionPhoto)
        .where(SessionPhoto.round_id == round_id, SessionPhoto.status == PhotoStatus.PENDING)
        .with_for_update(skip_locked=True)
    ):
        photo.status = PhotoStatus.FAILED
        photo.error = "ProcessingError"
        photo.processed_at = datetime.now(UTC)
    db.flush()
    if not _has_pending(db, round_id):
        rnd.status = RoundStatus.REVIEW
    db.commit()


def _detect_faces(db: Session, eng: FaceEngine, photo: SessionPhoto) -> None:
    storage = get_storage()
    try:
        assert photo.storage_key is not None
        img = load_image(storage.get(photo.storage_key))
        photo.width, photo.height = img.size
        faces = eng.analyze(img)
    except Exception as exc:  # keep the round usable if one photo is broken
        photo.status = PhotoStatus.FAILED
        photo.error = type(exc).__name__
        photo.processed_at = datetime.now(UTC)
        return
    for f in faces:
        db.add(
            Detection(
                photo_id=photo.id,
                bbox=[round(v, 1) for v in f.bbox],
                quality=f.quality,
                embedding=f.embedding.tolist(),
                model_version=eng.model_version,
                decision=Decision.UNKNOWN,
                expires_at=photo.expires_at,
            )
        )
    try:
        storage.put(preview_key(photo.storage_key), preview_jpeg(img), "image/jpeg")
        photo.has_preview = True
    except Exception:  # only a convenience: the app falls back to the original
        photo.has_preview = False
    photo.status = PhotoStatus.DONE
    photo.processed_at = datetime.now(UTC)


def _match_round(db: Session, round_id: int, version: str) -> None:
    """(Re)match every face of the round. Quick, so the round stays locked while it runs."""
    db.flush()
    rnd = _lock_round(db, round_id)
    if rnd is None or rnd.status == RoundStatus.CONFIRMED:
        return
    sess = db.get(ClassSession, rnd.session_id)
    assert sess is not None
    detections = list(
        db.scalars(
            select(Detection)
            .join(SessionPhoto, SessionPhoto.id == Detection.photo_id)
            .where(
                SessionPhoto.round_id == round_id,
                Detection.embedding.is_not(None),
                Detection.model_version == version,
            )
            .order_by(Detection.photo_id, Detection.id)
            .execution_options(populate_existing=True)
        )
    )
    matches = match_faces(
        [np.asarray(d.embedding, dtype=np.float32) for d in detections],
        [d.quality for d in detections],
        class_gallery(db, sess.class_id, version),
        thresholds(),
        groups=[d.photo_id for d in detections],
    )
    for m in matches:
        d = detections[m.face_index]
        d.matched_student_id = m.student_id
        d.score = round(m.score, 4)
        d.decision = m.decision
    if not _has_pending(db, round_id):
        rnd.status = RoundStatus.REVIEW


def enroll_faces(db: Session, student_id: int, images: list[bytes]) -> tuple[int, str, list[str]]:
    """Embed enrollment selfies. Returns (saved, model_version, errors).

    Each image must contain exactly one usable face. Images are never stored.
    """
    eng = engine()
    th = thresholds()
    embeddings: list[tuple[np.ndarray, float]] = []
    errors: list[str] = []
    for i, data in enumerate(images, start=1):
        try:
            faces = eng.analyze(load_image(data, max_side=1280), single_face=True)
        except Exception:
            errors.append(f"Ảnh {i}: không đọc được ảnh")
            continue
        if len(faces) != 1:
            errors.append(f"Ảnh {i}: cần đúng 1 khuôn mặt, tìm thấy {len(faces)}")
            continue
        if faces[0].quality < th.min_quality:
            errors.append(f"Ảnh {i}: khuôn mặt quá nhỏ, mờ hoặc nghiêng")
            continue
        embeddings.append((faces[0].embedding, faces[0].quality))
    if errors:
        return 0, eng.model_version, errors

    # All selfies must belong to the same person.
    ref = embeddings[0][0]
    for i, (e, _) in enumerate(embeddings[1:], start=2):
        if float(e @ ref) < get_settings().match_single_min:
            return 0, eng.model_version, [f"Ảnh {i}: có vẻ không cùng một người với ảnh 1"]

    db.execute(
        delete(FaceProfile).where(
            FaceProfile.student_id == student_id, FaceProfile.source == "enroll"
        )
    )
    for e, q in embeddings:
        db.add(
            FaceProfile(
                student_id=student_id,
                embedding=e.tolist(),
                source="enroll",
                quality=q,
                model_version=eng.model_version,
            )
        )
    return len(embeddings), eng.model_version, []


def process_enrollment(job_id: int) -> None:
    """Worker job: embed the selfies of an enrollment job, then delete them."""
    db = get_sessionmaker()()
    storage = get_storage()
    errors: list[str] = ["Lỗi hệ thống khi xử lý ảnh, vui lòng thử lại"]
    try:
        job = db.get(EnrollmentJob, job_id)
        if job is None or job.status != "pending":
            return
        student_id = job.student_id
        keys = list(job.storage_keys)
        try:
            if not _has_consent(db, student_id):
                errors = ["Chưa đồng ý xử lý dữ liệu khuôn mặt"]
            else:
                images = [storage.get(k) for k in keys]
                saved, _, errors = enroll_faces(db, student_id, images)
        except Exception:
            db.rollback()  # `job` stays in the session and reloads below
            raise
        finally:
            # Selfies are biometric data: delete them whatever happened above.
            _delete_keys(storage, keys)
            job.storage_keys = []
            job.status = "failed" if errors else "done"
            job.message = "; ".join(errors) if errors else f"Đã lưu {saved} ảnh"
            job.finished_at = datetime.now(UTC)
            db.commit()
    finally:
        db.close()
    if not errors:
        # Not part of the student's wait: run it after the selfies and class photos.
        enqueue(rematch_unknown_faces, student_id, queue=BACKGROUND_QUEUE)


def _has_consent(db: Session, student_id: int) -> bool:
    return student_id in consenting_students(db, [student_id])


def _delete_keys(storage: Storage, keys: list[str]) -> None:
    for k in keys:
        try:
            storage.delete(k)
        except Exception:  # keep going: the cleanup job retries leftovers
            continue


def rematch_unknown_faces(student_id: int) -> None:
    """After a (late) enrollment, look for this student among unknown faces
    of classes they attend, in sessions that are still within retention."""
    db = get_sessionmaker()()
    try:
        _rematch(db, student_id)
        db.commit()
    finally:
        db.close()


def _rematch(db: Session, student_id: int) -> None:
    version = model_version()
    profiles = [
        np.asarray(p.embedding, dtype=np.float32)
        for p in db.scalars(
            select(FaceProfile).where(
                FaceProfile.student_id == student_id,
                FaceProfile.model_version == version,
            )
        )
    ]
    if not profiles:
        return
    gallery = np.stack(profiles)
    now = datetime.now(UTC)
    rows = db.execute(
        select(Detection, SessionPhoto.round_id)
        .join(SessionPhoto, SessionPhoto.id == Detection.photo_id)
        .join(AttendanceRound, AttendanceRound.id == SessionPhoto.round_id)
        .join(ClassSession, ClassSession.id == AttendanceRound.session_id)
        .join(Enrollment, Enrollment.class_id == ClassSession.class_id)
        .where(
            Enrollment.student_id == student_id,
            Detection.decision == Decision.UNKNOWN,
            Detection.embedding.is_not(None),
            Detection.model_version == version,
            Detection.expires_at > now,
        )
    ).all()
    if not _has_consent(db, student_id):
        return
    already_seen = set(
        db.scalars(
            select(RoundMark.round_id).where(
                RoundMark.student_id == student_id, RoundMark.seen.is_(True)
            )
        )
    )
    low = get_settings().match_single_min
    best_per_round: dict[int, tuple[Detection, float]] = {}
    for det, round_id in rows:
        if round_id in already_seen:  # nothing to add: the student already counts there
            continue
        score = score_against(np.asarray(det.embedding, dtype=np.float32), gallery)
        if score >= low and score > best_per_round.get(round_id, (det, -1.0))[1]:
            best_per_round[round_id] = (det, score)
    for round_id, (det, score) in best_per_round.items():
        exists = db.scalar(
            select(MatchSuggestion.id).where(
                MatchSuggestion.detection_id == det.id,
                MatchSuggestion.student_id == student_id,
            )
        )
        if exists is None:
            db.add(
                MatchSuggestion(
                    detection_id=det.id,
                    student_id=student_id,
                    round_id=round_id,
                    score=round(score, 4),
                    status=SuggestionStatus.PENDING,
                )
            )


def cleanup_expired() -> dict[str, int]:
    """Daily job: delete class photos and unknown-face embeddings past retention, and the
    selfies of enrollment jobs that never finished (worker crash)."""
    db = get_sessionmaker()()
    storage = get_storage()
    now = datetime.now(UTC)
    removed = {"photos": 0, "embeddings": 0, "enrollment_jobs": 0}
    try:
        for photo in db.scalars(
            select(SessionPhoto).where(
                SessionPhoto.expires_at <= now, SessionPhoto.storage_key.is_not(None)
            )
        ):
            assert photo.storage_key is not None
            for key in stored_keys(photo.storage_key):
                storage.delete(key)
            photo.storage_key = None
            photo.has_preview = False
            removed["photos"] += 1
        for det in db.scalars(
            select(Detection).where(Detection.expires_at <= now, Detection.embedding.is_not(None))
        ):
            det.embedding = None
            removed["embeddings"] += 1
        stale = now - timedelta(hours=get_settings().enrollment_job_max_hours)
        for job in db.scalars(
            select(EnrollmentJob).where(
                EnrollmentJob.created_at <= stale, EnrollmentJob.status == "pending"
            )
        ):
            _delete_keys(storage, list(job.storage_keys))
            job.storage_keys = []
            job.status = "failed"
            job.message = "Quá thời gian xử lý, vui lòng đăng ký lại"
            job.finished_at = now
            removed["enrollment_jobs"] += 1
        db.commit()
    finally:
        db.close()
    return removed
