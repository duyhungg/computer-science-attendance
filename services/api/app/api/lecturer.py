from datetime import date
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, File, Form, Response, UploadFile
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import ratelimit
from app.core.config import get_settings
from app.core.deps import DB, LecturerUser
from app.core.errors import bad_request, conflict, forbidden, not_found
from app.models import (
    AppealStatus,
    AttendanceRound,
    Class,
    ClassSession,
    MatchSuggestion,
    Role,
    SessionPhoto,
    Student,
    SuggestionStatus,
    User,
)
from app.queue import enqueue
from app.schemas import (
    AddStudentIn,
    AddStudentRowError,
    AddStudentsIn,
    AddStudentsResult,
    AppealResolveIn,
    AppealView,
    AttendancePatchIn,
    AttendanceRow,
    ClassOut,
    ClassStats,
    DetectionOut,
    ImportedAccountOut,
    LecturerClassCreate,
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
    SessionStat,
    StatusCounts,
    StudentStat,
    SuggestionDecisionIn,
    SuggestionOut,
)
from app.services import (
    appeal_service,
    attendance_service,
    recognition,
    report_service,
    session_service,
)
from app.services.access import class_for, round_for, session_for
from app.services.audit import audit
from app.services.photo_images import preview_key
from app.services.roster_import import (
    AddStudentError,
    ParsedRoster,
    RosterError,
    add_student,
    import_roster,
    parse_roster,
)
from app.services.uploads import read_image, sniff_type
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


def _parse_upload(file: UploadFile) -> ParsedRoster:
    data = file.file.read(MAX_ROSTER_BYTES + 1)
    if len(data) > MAX_ROSTER_BYTES:
        raise bad_request("File quá lớn (tối đa 5 MB)")
    try:
        return parse_roster(data, file.filename or "")
    except RosterError as exc:
        raise bad_request(str(exc)) from exc


@router.post("/classes", response_model=ClassOut, status_code=201)
def create_class(body: LecturerClassCreate, db: DB, user: LecturerUser) -> Class:
    """Create a class by hand; students are then added one by one or pasted as a list.

    A lecturer creates their own class; an admin picks the lecturer (or teaches it themselves,
    as with an Excel import).
    """
    lecturer_id = body.lecturer_id or user.id
    if lecturer_id != user.id:
        if user.role != Role.ADMIN:
            raise forbidden("Giảng viên chỉ tạo được lớp của chính mình")
        lecturer = db.get(User, lecturer_id)
        if lecturer is None or lecturer.role != Role.LECTURER or not lecturer.is_active:
            raise bad_request("Người được chọn không phải giảng viên đang hoạt động")
    if body.semester_end < date.today():
        # Photos of a class are deleted N days after its semester ends.
        raise bad_request("Ngày kết thúc học kỳ đã qua")
    cls = Class(**body.model_dump(exclude={"lecturer_id"}), lecturer_id=lecturer_id)
    db.add(cls)
    db.flush()
    audit(db, user.id, "create", "class", cls.id)
    db.commit()
    return cls


@router.post("/classes/{class_id}/students/bulk", response_model=AddStudentsResult)
def add_class_students(
    class_id: int, body: AddStudentsIn, db: DB, user: LecturerUser
) -> AddStudentsResult:
    """Add a pasted list; a bad row is reported and skipped, the others still go in."""
    cls = class_for(db, user, class_id)
    added: list[ImportedAccountOut] = []
    errors: list[AddStudentRowError] = []
    for row in body.students:
        try:
            with db.begin_nested():
                account = add_student(
                    db,
                    cls,
                    student_code=row.student_code,
                    full_name=row.full_name,
                    email=row.email,
                    actor_id=user.id,
                )
            added.append(ImportedAccountOut(**account.__dict__))
        except AddStudentError as exc:
            errors.append(AddStudentRowError(student_code=row.student_code, message=str(exc)))
        except IntegrityError:
            errors.append(
                AddStudentRowError(
                    student_code=row.student_code, message="Mã hoặc email đã tồn tại"
                )
            )
    db.commit()
    return AddStudentsResult(added=added, errors=errors)


@router.post("/classes/{class_id}/students", response_model=ImportedAccountOut, status_code=201)
def add_class_student(
    class_id: int, body: AddStudentIn, db: DB, user: LecturerUser
) -> ImportedAccountOut:
    """Add one student to an existing class, creating the account (Google sign-in) if needed."""
    cls = class_for(db, user, class_id)
    try:
        account = add_student(
            db,
            cls,
            student_code=body.student_code,
            full_name=body.full_name,
            email=body.email,
            actor_id=user.id,
        )
    except AddStudentError as exc:
        db.rollback()
        raise conflict(str(exc)) from exc
    db.commit()
    return ImportedAccountOut(**account.__dict__)


@router.post("/classes/import/preview", response_model=RosterPreview)
def preview_roster_import(
    file: Annotated[UploadFile, File()], db: DB, user: LecturerUser
) -> RosterPreview:
    roster = _parse_upload(file)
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
def import_class_roster(
    file: Annotated[UploadFile, File()],
    course_code: Annotated[str, Form(min_length=1, max_length=50)],
    name: Annotated[str, Form(min_length=1, max_length=255)],
    semester: Annotated[str, Form(min_length=1, max_length=20)],
    semester_end: Annotated[date, Form()],
    db: DB,
    user: LecturerUser,
) -> RosterImportResult:
    roster = _parse_upload(file)
    cls, accounts = import_roster(
        db,
        roster,
        lecturer_id=user.id,
        course_code=course_code.strip(),
        name=name.strip(),
        semester=semester.strip(),
        semester_end=semester_end,
    )
    created = sum(1 for a in accounts if a.created)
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
    return session_service.open_session(
        db, user, cls, body.late_after_minutes, body.schedule_id, body.occurrence_date
    )


@router.get("/classes/{class_id}/report.xlsx")
def class_report(class_id: int, db: DB, user: LecturerUser) -> Response:
    cls = class_for(db, user, class_id)
    filename = f"chuyen-can-{cls.course_code}-{cls.semester}.xlsx"
    return Response(
        report_service.class_report_xlsx(db, cls),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": 'attachment; filename="chuyen-can.xlsx"; '
            f"filename*=UTF-8''{quote(filename)}"
        },
    )


@router.get("/classes/{class_id}/stats", response_model=ClassStats)
def class_stats(class_id: int, db: DB, user: LecturerUser) -> ClassStats:
    cls = class_for(db, user, class_id)
    sessions, students = report_service.class_stats(db, cls)
    return ClassStats(
        class_id=cls.id,
        closed_sessions=len(sessions),
        sessions=[
            SessionStat(session_id=s.id, started_at=s.started_at, counts=StatusCounts(**c))
            for s, c in sessions
        ],
        students=[
            StudentStat(student_id=i, student_code=code, full_name=name, counts=StatusCounts(**c))
            for i, code, name, c in students
        ],
    )


# ---------------- sessions


@router.get("/sessions/{session_id}", response_model=SessionOut)
def get_session(session_id: int, db: DB, user: LecturerUser) -> ClassSession:
    sess, _ = session_for(db, user, session_id)
    return sess


@router.post("/sessions/{session_id}/rounds", response_model=RoundOut, status_code=201)
def open_round(session_id: int, db: DB, user: LecturerUser) -> AttendanceRound:
    sess, _ = session_for(db, user, session_id)
    return session_service.open_round(db, user, sess)


@router.get("/sessions/{session_id}/attendance", response_model=list[AttendanceRow])
def session_attendance(session_id: int, db: DB, user: LecturerUser) -> list[AttendanceRow]:
    sess, _ = session_for(db, user, session_id)
    round_no = {r.id: r.round_no for r in sess.rounds}
    return [
        AttendanceRow(
            student_id=row.student.id,
            student_code=row.student.student_code,
            full_name=row.student.full_name,
            status=row.status,
            check_in_at=row.check_in_at,
            first_seen_round_no=round_no.get(row.first_seen_round_id)
            if row.first_seen_round_id
            else None,
            overridden=row.overridden,
            note=row.note,
        )
        for row in attendance_service.attendance_rows(db, sess)
    ]


@router.patch("/sessions/{session_id}/attendance", response_model=list[AttendanceRow])
def patch_attendance(
    session_id: int, body: AttendancePatchIn, db: DB, user: LecturerUser
) -> list[AttendanceRow]:
    sess, _ = session_for(db, user, session_id)
    session_service.override_attendance(
        db,
        user,
        sess,
        [session_service.OverrideItem(i.student_id, i.status, i.note) for i in body.items],
    )
    return session_attendance(session_id, db, user)


@router.post("/sessions/{session_id}/close", response_model=SessionOut)
def close_session(session_id: int, db: DB, user: LecturerUser) -> ClassSession:
    sess, _ = session_for(db, user, session_id)
    return session_service.close_session(db, user, sess)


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
    return session_service.decide_suggestion(db, user, sug, rnd, sess, body.accept)


@router.get("/sessions/{session_id}/appeals", response_model=list[AppealView])
def list_appeals(session_id: int, db: DB, user: LecturerUser) -> list[AppealView]:
    return appeal_service.lecturer_appeals(db, user, session_id=session_id)


@router.get("/appeals", response_model=list[AppealView])
def my_class_appeals(
    db: DB, user: LecturerUser, status: AppealStatus | None = None
) -> list[AppealView]:
    """Appeals across all the lecturer's classes, newest first."""
    return appeal_service.lecturer_appeals(db, user, status=status)


@router.post("/appeals/{appeal_id}/resolve", response_model=AppealView)
def resolve_appeal(appeal_id: int, body: AppealResolveIn, db: DB, user: LecturerUser) -> AppealView:
    """Accept (granting `new_status`, which overrides the record) or reject an appeal."""
    return appeal_service.resolve(db, user, appeal_id, body)


# ---------------- rounds


@router.post("/rounds/{round_id}/photos", response_model=PhotoOut, status_code=202)
def upload_photo(
    round_id: int, db: DB, user: LecturerUser, file: Annotated[UploadFile, File()]
) -> PhotoOut:
    ratelimit.check("upload", str(user.id), get_settings().rate_upload_per_user)
    # A plain `def` on purpose: a handler waiting for the database must hold up a thread, not
    # the event loop with every other user's request on it.
    rnd, sess, cls = round_for(db, user, round_id)
    data, ctype = read_image(file)
    photo = session_service.add_photo(db, rnd, sess, cls, data, ctype)
    enqueue(recognition.process_round, round_id)
    db.refresh(photo)
    return PhotoOut.model_validate(photo)


_PRIVATE_IMAGE = {"Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff"}


def _photo_for(db: Session, user: User, photo_id: int) -> SessionPhoto:
    """A photo that still exists, of a class this lecturer teaches."""
    photo = db.get(SessionPhoto, photo_id)
    if photo is None or photo.storage_key is None:
        raise not_found("Ảnh không còn")
    round_for(db, user, photo.round_id)
    return photo


@router.get("/photos/{photo_id}/image")
def photo_image(photo_id: int, db: DB, user: LecturerUser, preview: bool = False) -> Response:
    """The class photo; preview=true gives the small copy (the original if there is none)."""
    photo = _photo_for(db, user, photo_id)
    assert photo.storage_key is not None
    key = preview_key(photo.storage_key) if preview and photo.has_preview else photo.storage_key
    storage = get_storage()
    url = storage.url(key)
    if url:
        return Response(status_code=307, headers={"Location": url})
    data = storage.get(key)
    return Response(
        data,
        media_type=sniff_type(data) or "application/octet-stream",
        headers=_PRIVATE_IMAGE,
    )


@router.get("/photos/{photo_id}/faces")
def photo_faces(photo_id: int, db: DB, user: LecturerUser) -> Response:
    """Every face of the photo cut out, for the lecturer to compare with a name.

    One JPEG (layout: services/photo_images.py), faces in the order of their detection id.
    Built on request and never stored.
    """
    photo = _photo_for(db, user, photo_id)
    return Response(
        session_service.photo_face_sheet(db, photo), media_type="image/jpeg", headers=_PRIVATE_IMAGE
    )


@router.get("/rounds/{round_id}/result", response_model=RoundResult)
def round_result(round_id: int, db: DB, user: LecturerUser) -> RoundResult:
    rnd, sess, cls = round_for(db, user, round_id)
    view = session_service.round_view(db, rnd, sess)
    photo_out = []
    for p in view.photos:
        po = PhotoOut.model_validate(p)
        if p.storage_key:
            po.url = f"/api/v1/photos/{p.id}/image"
            po.preview_url = f"{po.url}?preview=true"
        photo_out.append(po)
    return RoundResult(
        round=RoundOut.model_validate(rnd),
        photos=photo_out,
        detections=[DetectionOut.model_validate(d) for d in view.detections],
        proposed_present_ids=view.proposed,
        needs_review_ids=view.review,
        previously_seen_ids=view.previously_seen,
        roster=_roster_entries(db, cls.id),
    )


@router.post("/rounds/{round_id}/confirm", response_model=RoundOut)
def confirm_round(
    round_id: int, body: RoundConfirmIn, db: DB, user: LecturerUser
) -> AttendanceRound:
    rnd, sess, cls = round_for(db, user, round_id)
    faces = {f.detection_id: f.student_id for f in body.faces}
    return session_service.confirm_round(
        db, user, rnd, sess, cls, set(body.present_student_ids), faces
    )
