import io
from datetime import UTC, date, datetime
from typing import Annotated

from fastapi import APIRouter, File, Form, Response, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select

from app.core.config import get_settings
from app.core.deps import DB, LecturerUser
from app.core.errors import bad_request, conflict, not_found
from app.models import (
    Appeal,
    AttendanceRecord,
    AttendanceRound,
    Class,
    ClassSession,
    Detection,
    MatchSuggestion,
    Role,
    RoundMark,
    RoundStatus,
    SessionPhoto,
    SessionStatus,
    Student,
    SuggestionStatus,
)
from app.queue import enqueue
from app.schemas import (
    AppealOut,
    AttendancePatchIn,
    AttendanceRow,
    ClassOut,
    DetectionOut,
    ImportedAccountOut,
    PhotoOut,
    RosterEntry,
    RosterImportResult,
    RosterPreview,
    RosterStudentOut,
    RoundConfirmIn,
    RoundOut,
    RoundResult,
    SessionCreate,
    SessionOut,
    SuggestionDecisionIn,
    SuggestionOut,
)
from app.services import attendance_service, recognition
from app.services.access import class_for, round_for, session_for
from app.services.audit import audit
from app.services.roster_import import (
    ParsedRoster,
    RosterError,
    import_roster,
    parse_roster,
)
from app.services.uploads import read_image
from app.storage import get_storage

router = APIRouter(tags=["lecturer"])


def _roster_entries(db: DB, class_id: int) -> list[RosterEntry]:
    students = attendance_service.roster(db, class_id)
    with_face = attendance_service.students_with_face(
        db, [s.id for s in students], recognition.model_version()
    )
    return [
        RosterEntry(
            id=s.id, student_code=s.student_code, full_name=s.full_name, has_face=s.id in with_face
        )
        for s in students
    ]


# ---------------- classes


@router.get("/classes", response_model=list[ClassOut])
def my_classes(db: DB, user: LecturerUser) -> list[Class]:
    q = select(Class).order_by(Class.semester.desc(), Class.name)
    if user.role != Role.ADMIN:
        q = q.where(Class.lecturer_id == user.id)
    return list(db.scalars(q))


MAX_ROSTER_BYTES = 5 * 1024 * 1024


async def _parse_upload(file: UploadFile) -> ParsedRoster:
    data = await file.read(MAX_ROSTER_BYTES + 1)
    if len(data) > MAX_ROSTER_BYTES:
        raise bad_request("File quá lớn (tối đa 5 MB)")
    try:
        return parse_roster(data, file.filename or "")
    except RosterError as exc:
        raise bad_request(str(exc)) from exc


@router.post("/classes/import/preview", response_model=RosterPreview)
async def preview_roster_import(
    file: Annotated[UploadFile, File()], db: DB, user: LecturerUser
) -> RosterPreview:
    roster = await _parse_upload(file)
    codes = [s.student_code for s in roster.students]
    existing = set(db.scalars(select(Student.student_code).where(Student.student_code.in_(codes))))
    return RosterPreview(
        course_code=roster.course_code,
        name=roster.name,
        semester=roster.semester,
        semester_end=roster.semester_end,
        lecturer_name=roster.lecturer_name,
        students=[
            RosterStudentOut(**s.__dict__, exists=s.student_code in existing)
            for s in roster.students
        ],
    )


@router.post("/classes/import", response_model=RosterImportResult, status_code=201)
async def import_class_roster(
    file: Annotated[UploadFile, File()],
    course_code: Annotated[str, Form(min_length=1, max_length=50)],
    name: Annotated[str, Form(min_length=1, max_length=255)],
    semester: Annotated[str, Form(min_length=1, max_length=20)],
    semester_end: Annotated[date, Form()],
    db: DB,
    user: LecturerUser,
) -> RosterImportResult:
    roster = await _parse_upload(file)
    cls, accounts = import_roster(
        db,
        roster,
        lecturer_id=user.id,
        course_code=course_code.strip(),
        name=name.strip(),
        semester=semester.strip(),
        semester_end=semester_end,
    )
    created = sum(1 for a in accounts if a.password)
    audit(
        db,
        user.id,
        "import",
        "class",
        cls.id,
        after={"students": len(accounts), "created": created},
    )
    db.commit()
    return RosterImportResult(
        class_=ClassOut.model_validate(cls),
        created=created,
        existing=len(accounts) - created,
        accounts=[ImportedAccountOut(**a.__dict__) for a in accounts],
    )


@router.get("/classes/{class_id}", response_model=ClassOut)
def get_class(class_id: int, db: DB, user: LecturerUser) -> Class:
    return class_for(db, user, class_id)


@router.get("/classes/{class_id}/roster", response_model=list[RosterEntry])
def get_roster(class_id: int, db: DB, user: LecturerUser) -> list[RosterEntry]:
    class_for(db, user, class_id)
    return _roster_entries(db, class_id)


@router.get("/classes/{class_id}/sessions", response_model=list[SessionOut])
def list_sessions(class_id: int, db: DB, user: LecturerUser) -> list[ClassSession]:
    class_for(db, user, class_id)
    return list(
        db.scalars(
            select(ClassSession)
            .where(ClassSession.class_id == class_id)
            .order_by(ClassSession.started_at.desc())
        )
    )


@router.post("/classes/{class_id}/sessions", response_model=SessionOut, status_code=201)
def open_session(class_id: int, body: SessionCreate, db: DB, user: LecturerUser) -> ClassSession:
    cls = class_for(db, user, class_id)
    sess = ClassSession(
        class_id=class_id,
        late_after_minutes=body.late_after_minutes
        if body.late_after_minutes is not None
        else cls.late_after_minutes,
        started_at=datetime.now(UTC),
        status=SessionStatus.OPEN,
    )
    db.add(sess)
    db.flush()
    audit(db, user.id, "open", "session", sess.id)
    db.commit()
    db.refresh(sess)
    return sess


@router.get("/classes/{class_id}/report.xlsx")
def class_report(class_id: int, db: DB, user: LecturerUser) -> StreamingResponse:
    from openpyxl import Workbook

    cls = class_for(db, user, class_id)
    sessions = list(
        db.scalars(
            select(ClassSession)
            .where(ClassSession.class_id == class_id)
            .order_by(ClassSession.started_at)
        )
    )
    students = attendance_service.roster(db, class_id)
    records = {
        (r.session_id, r.student_id): r
        for r in db.scalars(
            select(AttendanceRecord).where(
                AttendanceRecord.session_id.in_([s.id for s in sessions] or [-1])
            )
        )
    }
    labels = {
        "present": "Có mặt",
        "late": "Trễ",
        "absent": "Vắng",
        "excused": "Có phép",
        "left_early": "Về sớm",
    }
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "Chuyen can"
    ws.append(
        ["Mã SV", "Họ tên"]
        + [s.started_at.astimezone().strftime("%d/%m %H:%M") for s in sessions]
        + ["Có mặt", "Trễ", "Vắng"]
    )
    for st in students:
        statuses = [
            records[(s.id, st.id)].status if (s.id, st.id) in records else "" for s in sessions
        ]
        ws.append(
            [st.student_code, st.full_name]
            + [labels.get(x, "") for x in statuses]
            + [
                statuses.count("present"),
                statuses.count("late"),
                statuses.count("absent"),
            ]
        )
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    filename = f"chuyen-can-{cls.course_code}-{cls.semester}.xlsx"
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------- sessions


@router.get("/sessions/{session_id}", response_model=SessionOut)
def get_session(session_id: int, db: DB, user: LecturerUser) -> ClassSession:
    sess, _ = session_for(db, user, session_id)
    return sess


@router.post("/sessions/{session_id}/rounds", response_model=RoundOut, status_code=201)
def open_round(session_id: int, db: DB, user: LecturerUser) -> AttendanceRound:
    sess, _ = session_for(db, user, session_id)
    if sess.status == SessionStatus.CLOSED:
        raise conflict("Buổi học đã chốt, không mở thêm lượt")
    next_no = (
        db.scalar(
            select(func.max(AttendanceRound.round_no)).where(
                AttendanceRound.session_id == session_id
            )
        )
        or 0
    ) + 1
    rnd = AttendanceRound(
        session_id=session_id,
        round_no=next_no,
        taken_at=datetime.now(UTC),
        status=RoundStatus.PROCESSING,
    )
    db.add(rnd)
    db.flush()
    audit(db, user.id, "open", "round", rnd.id, after={"round_no": next_no})
    db.commit()
    return rnd


@router.get("/sessions/{session_id}/attendance", response_model=list[AttendanceRow])
def session_attendance(session_id: int, db: DB, user: LecturerUser) -> list[AttendanceRow]:
    sess, _ = session_for(db, user, session_id)
    attendance_service.recompute(db, session_id)
    db.commit()
    round_no = {r.id: r.round_no for r in sess.rounds}
    records = {
        r.student_id: r
        for r in db.scalars(
            select(AttendanceRecord).where(AttendanceRecord.session_id == session_id)
        )
    }
    rows = []
    for st in attendance_service.roster(db, sess.class_id):
        rec = records[st.id]
        rows.append(
            AttendanceRow(
                student_id=st.id,
                student_code=st.student_code,
                full_name=st.full_name,
                status=rec.status,
                check_in_at=rec.check_in_at,
                first_seen_round_no=round_no.get(rec.first_seen_round_id)
                if rec.first_seen_round_id
                else None,
                overridden=rec.override_status is not None,
                note=rec.note,
            )
        )
    return rows


@router.patch("/sessions/{session_id}/attendance", response_model=list[AttendanceRow])
def patch_attendance(
    session_id: int, body: AttendancePatchIn, db: DB, user: LecturerUser
) -> list[AttendanceRow]:
    sess, _ = session_for(db, user, session_id)
    if sess.status == SessionStatus.CLOSED and user.role != Role.ADMIN:
        raise conflict("Buổi học đã chốt; chỉ sửa được qua khiếu nại")
    attendance_service.recompute(db, session_id)
    db.flush()
    roster_ids = {s.id for s in attendance_service.roster(db, sess.class_id)}
    for item in body.items:
        if item.student_id not in roster_ids:
            raise bad_request(f"Sinh viên {item.student_id} không thuộc lớp")
        rec = db.get(AttendanceRecord, (session_id, item.student_id))
        assert rec is not None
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
            f"{session_id}:{item.student_id}",
            before=before,
            after={"override": item.status, "note": rec.note},
        )
    db.commit()
    return session_attendance(session_id, db, user)


@router.post("/sessions/{session_id}/close", response_model=SessionOut)
def close_session(session_id: int, db: DB, user: LecturerUser) -> ClassSession:
    sess, _ = session_for(db, user, session_id)
    if sess.status == SessionStatus.CLOSED:
        return sess
    unconfirmed = [r.round_no for r in sess.rounds if r.status != RoundStatus.CONFIRMED]
    if unconfirmed:
        raise conflict(f"Còn lượt chưa xác nhận: {unconfirmed}")
    attendance_service.recompute(db, session_id)
    sess.status = SessionStatus.CLOSED
    sess.closed_at = datetime.now(UTC)
    audit(db, user.id, "close", "session", session_id)
    db.commit()
    return sess


@router.get("/sessions/{session_id}/suggestions", response_model=list[SuggestionOut])
def list_suggestions(session_id: int, db: DB, user: LecturerUser) -> list[MatchSuggestion]:
    session_for(db, user, session_id)
    return list(
        db.scalars(
            select(MatchSuggestion)
            .join(AttendanceRound, AttendanceRound.id == MatchSuggestion.round_id)
            .where(
                AttendanceRound.session_id == session_id,
                MatchSuggestion.status == SuggestionStatus.PENDING,
            )
        )
    )


@router.post("/suggestions/{suggestion_id}/decision", response_model=SuggestionOut)
def decide_suggestion(
    suggestion_id: int, body: SuggestionDecisionIn, db: DB, user: LecturerUser
) -> MatchSuggestion:
    sug = db.get(MatchSuggestion, suggestion_id)
    if sug is None:
        raise not_found()
    rnd, sess, _ = round_for(db, user, sug.round_id)
    if sug.status != SuggestionStatus.PENDING:
        raise conflict("Đề xuất đã được xử lý")
    sug.status = SuggestionStatus.ACCEPTED if body.accept else SuggestionStatus.REJECTED
    sug.decided_by = user.id
    if body.accept:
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
            det.decision = "matched"
            det.embedding = None
        db.flush()
        attendance_service.recompute(db, sess.id)
    audit(db, user.id, "suggestion", "match_suggestion", sug.id, after={"accept": body.accept})
    db.commit()
    return sug


@router.get("/sessions/{session_id}/appeals", response_model=list[AppealOut])
def list_appeals(session_id: int, db: DB, user: LecturerUser) -> list[Appeal]:
    session_for(db, user, session_id)
    return list(db.scalars(select(Appeal).where(Appeal.session_id == session_id)))


# ---------------- rounds


@router.post("/rounds/{round_id}/photos", response_model=PhotoOut, status_code=202)
async def upload_photo(
    round_id: int, db: DB, user: LecturerUser, file: Annotated[UploadFile, File()]
) -> PhotoOut:
    rnd, sess, cls = round_for(db, user, round_id)
    if rnd.status == RoundStatus.CONFIRMED or sess.status == SessionStatus.CLOSED:
        raise conflict("Lượt này đã xác nhận")
    data, ctype = await read_image(file)
    photo = SessionPhoto(round_id=round_id, expires_at=recognition.expiry_for(cls))
    db.add(photo)
    db.flush()
    key = f"sessions/{sess.id}/rounds/{round_id}/{photo.id}"
    get_storage().put(key, data, ctype)
    photo.storage_key = key
    rnd.status = RoundStatus.PROCESSING
    db.commit()
    enqueue(recognition.process_round, round_id)
    db.refresh(photo)
    return PhotoOut.model_validate(photo)


@router.get("/photos/{photo_id}/image")
def photo_image(photo_id: int, db: DB, user: LecturerUser) -> Response:
    photo = db.get(SessionPhoto, photo_id)
    if photo is None or photo.storage_key is None:
        raise not_found("Ảnh không còn")
    round_for(db, user, photo.round_id)
    storage = get_storage()
    url = storage.url(photo.storage_key)
    if url:
        return Response(status_code=307, headers={"Location": url})
    return Response(
        storage.get(photo.storage_key),
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=300"},
    )


@router.get("/rounds/{round_id}/result", response_model=RoundResult)
def round_result(round_id: int, db: DB, user: LecturerUser) -> RoundResult:
    rnd, sess, cls = round_for(db, user, round_id)
    photos = list(db.scalars(select(SessionPhoto).where(SessionPhoto.round_id == round_id)))
    detections = list(
        db.scalars(
            select(Detection)
            .where(Detection.photo_id.in_([p.id for p in photos] or [-1]))
            .order_by(Detection.photo_id, Detection.id)
        )
    )
    proposed = sorted(
        {
            d.matched_student_id
            for d in detections
            if d.decision == "matched" and d.matched_student_id
        }
    )
    review = sorted(
        {
            d.matched_student_id
            for d in detections
            if d.decision == "review" and d.matched_student_id
        }
        - set(proposed)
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
                    RoundMark.round_id == round_id, RoundMark.seen.is_(True)
                )
            )
        )
        review = []
    s = get_settings()
    photo_out = []
    for p in photos:
        po = PhotoOut.model_validate(p)
        po.url = f"/api/v1/photos/{p.id}/image" if p.storage_key else None
        photo_out.append(po)
    _ = s
    return RoundResult(
        round=RoundOut.model_validate(rnd),
        photos=photo_out,
        detections=[DetectionOut.model_validate(d) for d in detections],
        proposed_present_ids=proposed,
        needs_review_ids=review,
        previously_seen_ids=previously_seen,
        roster=_roster_entries(db, cls.id),
    )


@router.post("/rounds/{round_id}/confirm", response_model=RoundOut)
def confirm_round(
    round_id: int, body: RoundConfirmIn, db: DB, user: LecturerUser
) -> AttendanceRound:
    rnd, sess, cls = round_for(db, user, round_id)
    if sess.status == SessionStatus.CLOSED:
        raise conflict("Buổi học đã chốt")
    if rnd.status == RoundStatus.PROCESSING:
        raise conflict("Ảnh của lượt này đang được xử lý")
    roster_ids = {s.id for s in attendance_service.roster(db, cls.id)}
    present = set(body.present_student_ids)
    if not present <= roster_ids:
        raise bad_request("Có sinh viên không thuộc lớp")

    detections = list(
        db.scalars(
            select(Detection)
            .join(SessionPhoto, SessionPhoto.id == Detection.photo_id)
            .where(SessionPhoto.round_id == round_id)
        )
    )
    by_student = {
        d.matched_student_id: d
        for d in detections
        if d.matched_student_id and d.decision in ("matched", "review")
    }
    s = get_settings()
    for sid in roster_ids:
        det = by_student.get(sid)
        seen = sid in present
        method = "ai" if det is not None and det.decision == "matched" and seen else "manual"
        mark = db.get(RoundMark, (round_id, sid))
        if mark is None:
            mark = RoundMark(round_id=round_id, student_id=sid, seen=seen, method=method)
            db.add(mark)
        mark.seen, mark.method = seen, method
        mark.detection_id = det.id if det is not None and seen else None
        mark.confirmed_by = user.id
        # A face the lecturer confirmed in "review" improves the student's profile.
        if det is not None and seen and det.decision == "review" and det.embedding is not None:
            _add_confirmed_profile(db, sid, det, s.max_confirmed_profiles)
    for d in detections:
        if d.matched_student_id in present:
            d.decision = "matched"
            d.embedding = None  # identified: no need to keep the embedding
        elif d.decision in ("matched", "review"):
            d.decision = "unknown"  # lecturer rejected the match; keep for late re-match
            d.matched_student_id = None
    rnd.status = RoundStatus.CONFIRMED
    db.flush()
    attendance_service.recompute(db, sess.id)
    audit(db, user.id, "confirm", "round", round_id, after={"present": sorted(present)})
    db.commit()
    return rnd


def _add_confirmed_profile(db: DB, student_id: int, det: Detection, limit: int) -> None:
    from app.models import FaceProfile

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
