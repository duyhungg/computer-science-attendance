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
    RoundStatus,
    SessionPhoto,
    SuggestionStatus,
)
from app.storage import get_storage
from face_ai import (
    Decision,
    MatchThresholds,
    get_engine,
    match_faces,
    model_version_for,
    score_against,
)
from face_ai.engine import load_image


def thresholds() -> MatchThresholds:
    s = get_settings()
    return MatchThresholds(
        high=s.match_threshold_high, low=s.match_threshold_low, min_quality=s.min_face_quality
    )


def engine():  # type: ignore[no-untyped-def]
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
    """Detect faces in new photos of a round, then (re)match all faces of the round."""
    db = get_sessionmaker()()
    try:
        _process_round(db, round_id)
        db.commit()
    finally:
        db.close()


def _process_round(db: Session, round_id: int) -> None:
    rnd = db.get(AttendanceRound, round_id)
    if rnd is None or rnd.status == RoundStatus.CONFIRMED:
        return
    sess = db.get(ClassSession, rnd.session_id)
    assert sess is not None
    cls = db.get(Class, sess.class_id)
    assert cls is not None
    eng = engine()
    storage = get_storage()

    pending = db.scalars(
        select(SessionPhoto).where(
            SessionPhoto.round_id == round_id, SessionPhoto.status == PhotoStatus.PENDING
        )
    ).all()
    for photo in pending:
        try:
            assert photo.storage_key is not None
            img = load_image(storage.get(photo.storage_key))
            photo.width, photo.height = img.size
            for f in eng.analyze(img):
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
            photo.status = PhotoStatus.DONE
        except Exception as exc:  # keep the round usable if one photo is broken
            photo.status = PhotoStatus.FAILED
            photo.error = type(exc).__name__
        photo.processed_at = datetime.now(UTC)
    db.flush()

    detections = list(
        db.scalars(
            select(Detection)
            .join(SessionPhoto, SessionPhoto.id == Detection.photo_id)
            .where(SessionPhoto.round_id == round_id, Detection.embedding.is_not(None))
            .order_by(Detection.id)
        )
    )
    gallery = class_gallery(db, cls.id, eng.model_version)
    matches = match_faces(
        [np.asarray(d.embedding, dtype=np.float32) for d in detections],
        [d.quality for d in detections],
        gallery,
        thresholds(),
    )
    for m in matches:
        d = detections[m.face_index]
        d.matched_student_id = m.student_id
        d.score = round(m.score, 4)
        d.decision = m.decision
    still_pending = db.scalar(
        select(SessionPhoto.id).where(
            SessionPhoto.round_id == round_id, SessionPhoto.status == PhotoStatus.PENDING
        )
    )
    if still_pending is None:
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
            faces = eng.analyze(load_image(data, max_side=1280))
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
        if float(e @ ref) < th.low:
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
    try:
        job = db.get(EnrollmentJob, job_id)
        if job is None or job.status != "pending":
            return
        images = [storage.get(k) for k in job.storage_keys]
        saved, _, errors = enroll_faces(db, job.student_id, images)
        job.status = "failed" if errors else "done"
        job.message = "; ".join(errors) if errors else f"Đã lưu {saved} ảnh"
        job.finished_at = datetime.now(UTC)
        for k in job.storage_keys:
            storage.delete(k)
        job.storage_keys = []
        db.commit()
        student_id = job.student_id
    finally:
        db.close()
    if not errors:
        rematch_unknown_faces(student_id)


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
    low = thresholds().low
    best_per_round: dict[int, tuple[Detection, float]] = {}
    for det, round_id in rows:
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
    """Daily job: delete class photos and unknown-face embeddings past retention."""
    db = get_sessionmaker()()
    storage = get_storage()
    now = datetime.now(UTC)
    removed = {"photos": 0, "embeddings": 0}
    try:
        for photo in db.scalars(
            select(SessionPhoto).where(
                SessionPhoto.expires_at <= now, SessionPhoto.storage_key.is_not(None)
            )
        ):
            assert photo.storage_key is not None
            storage.delete(photo.storage_key)
            photo.storage_key = None
            removed["photos"] += 1
        for det in db.scalars(
            select(Detection).where(Detection.expires_at <= now, Detection.embedding.is_not(None))
        ):
            det.embedding = None
            removed["embeddings"] += 1
        db.commit()
    finally:
        db.close()
    return removed
