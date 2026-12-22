from datetime import date, datetime, time
from typing import Any

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---- auth
class TokenPair(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"


class RefreshIn(BaseModel):
    refresh_token: str


class UserOut(ORM):
    id: int
    # Plain str on output: stored addresses are not re-validated (e.g. admin@x.local)
    email: str
    full_name: str
    role: str


class MeOut(UserOut):
    student_id: int | None = None
    student_code: str | None = None
    google_linked: bool = False


class GoogleCredentialIn(BaseModel):
    # The ID token returned by Google Identity Services ("credential").
    credential: str = Field(min_length=20, max_length=4096)


class GoogleCodeIn(BaseModel):
    # Authorization code from the app's own Google button, and the callback page it went to.
    code: str = Field(min_length=10, max_length=2048)
    redirect_uri: str = Field(min_length=10, max_length=512)


class GoogleCredentialOut(BaseModel):
    """A verified Google ID token, to pass on as `credential`."""

    credential: str


class GoogleSignupHint(BaseModel):
    """No account matches this Google account yet: ask for the student code (ADR 0005)."""

    email: str
    full_name: str


class GoogleSignInOut(BaseModel):
    """Tokens when an account matched; otherwise `signup` and no tokens."""

    access_token: str | None = None
    refresh_token: str | None = None
    token_type: str = "bearer"
    signup: GoogleSignupHint | None = None


class GoogleSignupIn(GoogleCredentialIn):
    student_code: str = Field(min_length=3, max_length=50, pattern=r"^[A-Za-z0-9._-]+$")
    full_name: str = Field(min_length=2, max_length=255)


class AuthProvidersOut(BaseModel):
    google_client_id: str | None = None
    # True: use the app's Google button (code flow, POST /auth/google/code) instead of Google's.
    google_code_flow: bool = False


# ---- admin
class UserCreate(BaseModel):
    # The person signs in with Google using this address (ADR 0006).
    email: EmailStr
    full_name: str
    role: str = Field(pattern="^(admin|lecturer|student)$")
    student_code: str | None = None


class ClassCreate(BaseModel):
    course_code: str
    name: str
    semester: str
    semester_end: date
    lecturer_id: int
    late_after_minutes: int = Field(default=10, ge=0, le=120)
    detect_left_early: bool = False


class LecturerClassCreate(BaseModel):
    """A class a lecturer creates by hand (no roster file); they become its lecturer."""

    course_code: str = Field(min_length=1, max_length=50)
    name: str = Field(min_length=1, max_length=255)
    semester: str = Field(min_length=1, max_length=20)
    semester_end: date
    late_after_minutes: int = Field(default=10, ge=0, le=120)
    detect_left_early: bool = False
    # Admin only: who teaches it (an active lecturer). Default, and always for a lecturer: oneself.
    lecturer_id: int | None = None


class ClassOut(ORM):
    id: int
    course_code: str
    name: str
    semester: str
    semester_end: date
    lecturer_id: int
    late_after_minutes: int
    detect_left_early: bool
    allow_join_requests: bool


class ClassSettingsIn(BaseModel):
    allow_join_requests: bool | None = None


class EnrollmentIn(BaseModel):
    student_codes: list[str]


class StudentOut(ORM):
    id: int
    student_code: str
    full_name: str


class RosterEntry(StudentOut):
    has_face: bool


# ---- sessions & rounds
class SessionCreate(BaseModel):
    late_after_minutes: int | None = Field(default=None, ge=0, le=120)
    # Start a timetable meeting (both or neither); without them the session is ad hoc.
    schedule_id: int | None = None
    occurrence_date: date | None = None


class RoundOut(ORM):
    id: int
    session_id: int
    round_no: int
    taken_at: datetime
    status: str


class SessionOut(ORM):
    id: int
    class_id: int
    started_at: datetime
    late_after_minutes: int
    status: str
    closed_at: datetime | None
    schedule_id: int | None = None
    occurrence_date: date | None = None
    scheduled_end: datetime | None = None
    room: str | None = None
    rounds: list[RoundOut] = []


class PhotoOut(ORM):
    id: int
    round_id: int
    status: str
    width: int | None
    height: int | None
    error: str | None
    url: str | None = None
    preview_url: str | None = None


class DetectionOut(ORM):
    id: int
    photo_id: int
    bbox: list[float]
    quality: float
    matched_student_id: int | None
    score: float
    decision: str


class RoundResult(BaseModel):
    round: RoundOut
    photos: list[PhotoOut]
    detections: list[DetectionOut]
    proposed_present_ids: list[int]
    needs_review_ids: list[int]
    previously_seen_ids: list[int]
    roster: list[RosterEntry]


class FaceDecisionIn(BaseModel):
    """What the lecturer said about one face: this student, or (null) not who the AI proposed."""

    detection_id: int
    student_id: int | None


class RoundConfirmIn(BaseModel):
    present_student_ids: list[int]
    faces: list[FaceDecisionIn] = Field(default=[], max_length=1000)


class AttendanceRow(BaseModel):
    student_id: int
    student_code: str
    full_name: str
    status: str
    check_in_at: datetime | None
    first_seen_round_no: int | None
    overridden: bool
    note: str | None


class AttendancePatchItem(BaseModel):
    student_id: int
    status: str | None = Field(default=None, pattern="^(present|late|absent|excused|left_early)$")
    note: str | None = Field(default=None, max_length=500)


class AttendancePatchIn(BaseModel):
    items: list[AttendancePatchItem]


class SuggestionOut(ORM):
    id: int
    detection_id: int
    student_id: int
    round_id: int
    score: float
    status: str


class SuggestionDecisionIn(BaseModel):
    accept: bool


# ---- students
class ConsentOut(ORM):
    version: str
    accepted_at: datetime
    revoked_at: datetime | None


class EnrollmentJobOut(ORM):
    id: int
    status: str
    message: str | None
    created_at: datetime
    finished_at: datetime | None


class EnrollmentStatus(BaseModel):
    enrolled: bool
    profiles: int
    last_job: EnrollmentJobOut | None
    # Pending selfie jobs of other students ahead of the last job; null unless it is pending.
    queue_ahead: int | None = None


class MyAttendanceRow(BaseModel):
    session_id: int
    class_id: int
    class_name: str
    started_at: datetime
    status: str
    check_in_at: datetime | None


class AppealIn(BaseModel):
    reason: str = Field(min_length=5, max_length=1000)


class AppealOut(ORM):
    id: int
    session_id: int
    student_id: int
    reason: str
    status: str
    response: str | None = None
    created_at: datetime | None = None
    resolved_at: datetime | None = None


class AppealView(BaseModel):
    """An appeal as the lecturer sees it, with the student's current result for the session."""

    id: int
    session_id: int
    session_started_at: datetime
    class_id: int
    class_name: str
    student_id: int
    student_code: str
    full_name: str
    reason: str
    status: str  # pending | accepted | rejected
    response: str | None
    created_at: datetime
    resolved_at: datetime | None
    current_status: str | None  # the attendance record now


class AppealResolveIn(BaseModel):
    accept: bool
    # Required when accepting: the result the lecturer grants.
    new_status: str | None = Field(default=None, pattern="^(present|late|excused|left_early)$")
    response: str | None = Field(default=None, max_length=1000)


# ---- roster import
class RosterStudentOut(BaseModel):
    student_code: str
    full_name: str
    birth_date: str | None = None
    admin_class: str | None = None
    exists: bool = False


class RosterPreview(BaseModel):
    course_code: str
    name: str
    semester: str
    semester_end: date | None
    lecturer_name: str | None
    students: list[RosterStudentOut]


class ImportedAccountOut(BaseModel):
    student_code: str
    full_name: str
    # Sign-in email (Google); students of the school domain also sign in by their MSSV address.
    email: str | None = None
    created: bool = False  # a new account (else it existed and was only enrolled)


class AddStudentsIn(BaseModel):
    students: list["AddStudentIn"] = Field(min_length=1, max_length=300)


class AddStudentRowError(BaseModel):
    student_code: str
    message: str


class AddStudentsResult(BaseModel):
    added: list[ImportedAccountOut]
    errors: list[AddStudentRowError]


class AddStudentIn(BaseModel):
    student_code: str = Field(min_length=1, max_length=50, pattern=r"^[A-Za-z0-9._-]+$")
    full_name: str = Field(min_length=1, max_length=255)
    # Optional login email (e.g. the student's Gmail, so Google sign-in works at once).
    # Used only when the account is new; an existing account keeps its email.
    email: EmailStr | None = None


class RosterImportResult(BaseModel):
    class_: ClassOut = Field(alias="class")
    created: int
    existing: int
    accounts: list[ImportedAccountOut]

    model_config = ConfigDict(populate_by_name=True)


# ---- statistics (dashboard charts)
class StatusCounts(BaseModel):
    present: int = 0
    late: int = 0
    absent: int = 0
    excused: int = 0
    left_early: int = 0


class SessionStat(BaseModel):
    session_id: int
    started_at: datetime
    counts: StatusCounts


class StudentStat(BaseModel):
    student_id: int
    student_code: str
    full_name: str
    counts: StatusCounts


class ClassStats(BaseModel):
    class_id: int
    closed_sessions: int
    sessions: list[SessionStat]
    students: list[StudentStat]


AddStudentsIn.model_rebuild()


class ScheduleIn(BaseModel):
    weekday: int = Field(ge=0, le=6, description="0 = Thứ 2 ... 6 = Chủ nhật")
    start_time: time
    end_time: time
    room: str | None = Field(default=None, max_length=50)
    valid_from: date | None = None  # default: today
    valid_to: date | None = None  # default: the class's semester end


class ScheduleOut(ORM):
    id: int
    class_id: int
    weekday: int
    start_time: time
    end_time: time
    room: str | None
    valid_from: date
    valid_to: date


class ScheduleExceptionIn(BaseModel):
    on_date: date  # the regular date of the meeting
    kind: str = Field(pattern="^(cancelled|moved)$")
    new_date: date | None = None
    new_start: time | None = None
    new_end: time | None = None
    new_room: str | None = Field(default=None, max_length=50)
    note: str | None = Field(default=None, max_length=255)


class ScheduleExceptionOut(ORM):
    id: int
    schedule_id: int
    on_date: date
    kind: str
    new_date: date | None
    new_start: time | None
    new_end: time | None
    new_room: str | None
    note: str | None


class OccurrenceOut(BaseModel):
    class_id: int
    class_name: str
    course_code: str
    schedule_id: int
    occurrence_date: date
    start: datetime
    end: datetime
    room: str | None
    cancelled: bool
    moved: bool
    exception_id: int | None
    note: str | None
    opens_at: datetime  # start - SCHEDULE_OPEN_EARLY_MINUTES
    can_open: bool  # inside the start window now
    session_id: int | None
    session_status: str | None


class MyMeetingOut(BaseModel):
    """One meeting in a student's own timetable, with their attendance once it is held."""

    class_id: int
    class_name: str
    course_code: str
    lecturer_name: str
    schedule_id: int | None  # None: a session the lecturer opened outside the timetable
    occurrence_date: date | None
    local_date: date  # the date it is held, Asia/Ho_Chi_Minh
    start: datetime
    end: datetime | None
    room: str | None
    cancelled: bool
    moved: bool
    note: str | None
    clash: bool  # overlaps another of the student's meetings
    session_id: int | None
    session_status: str | None
    my_status: str | None  # present | late | absent | excused | left_early, once recorded
    check_in_at: datetime | None


class OpenClassOut(BaseModel):
    """A class students may ask to join (ADR 0005): no roster, nothing about classmates."""

    id: int
    course_code: str
    name: str
    semester: str
    semester_end: date
    lecturer_name: str
    my_state: str | None  # enrolled | pending | rejected
    request_id: int | None


class JoinRequestIn(BaseModel):
    message: str | None = Field(default=None, max_length=300)


class JoinRequestOut(BaseModel):
    id: int
    class_id: int
    student_id: int
    student_code: str
    full_name: str
    email: str  # lets the lecturer check who signed up with a personal Gmail
    message: str | None
    status: str
    created_at: datetime
    decided_at: datetime | None


# ---- admin
class AdminUserOut(BaseModel):
    id: int
    email: str
    full_name: str
    role: str
    is_active: bool
    student_code: str | None
    google_linked: bool
    created_at: datetime


class AdminUserPage(BaseModel):
    items: list[AdminUserOut]
    total: int


class AdminUserUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=255)
    is_active: bool | None = None


class AdminClassOut(BaseModel):
    id: int
    course_code: str
    name: str
    semester: str
    semester_end: date
    lecturer_id: int
    lecturer_name: str
    students: int


class AdminClassUpdate(BaseModel):
    lecturer_id: int


class AuditLogOut(BaseModel):
    id: int
    at: datetime
    actor_id: int | None
    actor_name: str | None
    action: str
    entity: str
    entity_id: str
    before: dict[str, Any] | None
    after: dict[str, Any] | None


class AuditLogPage(BaseModel):
    items: list[AuditLogOut]
    next_before_id: int | None  # pass as before_id for the next (older) page
