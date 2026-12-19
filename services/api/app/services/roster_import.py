"""Import a class roster from a university Excel export (.xls or .xlsx).

Expected layout (the usual "DANH SÁCH ĐIỂM DANH" export): a few header lines such as
"Học kỳ: HK01 - Năm học: 2026-2027", "Môn học/Nhóm: <name> (<code>) - Nhóm 01",
"CBGD: <lecturer>", then a header row with "Mã SV" and either "Họ và tên lót" + "Tên"
or a single "Họ và tên" column. Rows without a student code are ignored.
"""

from __future__ import annotations

import io
import re
import secrets
import string
import unicodedata
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import hash_password
from app.models import Class, Enrollment, Role, Student, User
from app.services.audit import audit

MAX_ROWS = 2000


class RosterError(ValueError):
    pass


@dataclass
class RosterStudent:
    student_code: str
    full_name: str
    birth_date: str | None = None
    admin_class: str | None = None


@dataclass
class ParsedRoster:
    course_code: str = ""
    name: str = ""
    semester: str = ""
    semester_end: date | None = None
    lecturer_name: str | None = None
    students: list[RosterStudent] = field(default_factory=list)


def _norm(s: object) -> str:
    text = unicodedata.normalize("NFC", str(s or "")).strip()
    return re.sub(r"\s+", " ", text)


def _key(s: object) -> str:
    return _norm(s).lower()


def _cell(v: object) -> str:
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return _norm(v)


def _read_rows(data: bytes, filename: str) -> list[list[str]]:
    name = filename.lower()
    try:
        if name.endswith(".xls") or data[:4] == b"\xd0\xcf\x11\xe0":
            import xlrd

            sheet = xlrd.open_workbook(file_contents=data).sheet_by_index(0)
            return [
                [_cell(v) for v in sheet.row_values(r)] for r in range(min(sheet.nrows, MAX_ROWS))
            ]
        if name.endswith(".xlsx") or data[:2] == b"PK":
            from openpyxl import load_workbook

            ws = load_workbook(io.BytesIO(data), read_only=True, data_only=True).worksheets[0]
            return [
                [_cell(v) for v in row] for row in ws.iter_rows(max_row=MAX_ROWS, values_only=True)
            ]
    except Exception as exc:  # corrupt or password-protected file
        raise RosterError("Không đọc được file Excel") from exc
    raise RosterError("Chỉ hỗ trợ file .xls hoặc .xlsx")


def estimate_semester_end(semester: str) -> date | None:
    """HK01 2026-2027 -> 2027-01-31, HK02 -> 2027-06-30, HK03 (hè) -> 2027-08-31."""
    m = re.search(r"HK\s*0?(\d).*?(\d{4})\s*-\s*(\d{4})", semester, re.I)
    if not m:
        return None
    term, end_year = int(m.group(1)), int(m.group(3))
    return {1: date(end_year, 1, 31), 2: date(end_year, 6, 30), 3: date(end_year, 8, 31)}.get(term)


def parse_roster(data: bytes, filename: str) -> ParsedRoster:
    rows = _read_rows(data, filename)
    out = ParsedRoster()
    header_idx = None
    for i, row in enumerate(rows):
        line = " ".join(c for c in row if c)
        low = line.lower()
        if m := re.search(r"học kỳ\s*:\s*(\S+).*?năm học\s*:\s*(\d{4}\s*-\s*\d{4})", line, re.I):
            out.semester = f"{m.group(1)} {m.group(2).replace(' ', '')}"
        if low.startswith("môn học") and ":" in line:
            course = line.split(":", 1)[1].strip()
            if m := re.match(r"(.+?)\s*\(([^)]+)\)\s*(?:-\s*(.+))?$", course):
                out.course_code = m.group(2).strip()
                out.name = m.group(1).strip() + (f" - {m.group(3).strip()}" if m.group(3) else "")
            else:
                out.name = course
        if low.startswith("cbgd") and ":" in line:
            out.lecturer_name = re.sub(r"\(.*?\)", "", line.split(":", 1)[1]).strip() or None
        keys = [_key(c) for c in row]
        if any(k in ("mã sv", "mssv", "mã sinh viên", "mã số sinh viên") for k in keys):
            header_idx = i
            break
    if header_idx is None:
        raise RosterError("Không tìm thấy dòng tiêu đề có cột 'Mã SV'")

    keys = [_key(c) for c in rows[header_idx]]

    def col(*names: str) -> int | None:
        for n in names:
            if n in keys:
                return keys.index(n)
        return None

    c_code = col("mã sv", "mssv", "mã sinh viên", "mã số sinh viên")
    c_last = col("họ và tên lót", "họ lót", "họ và chữ lót", "họ")
    c_first = col("tên")
    c_full = col("họ và tên", "họ tên")
    c_dob = col("ngày sinh")
    c_cls = col("tên lớp", "lớp")
    assert c_code is not None
    if c_full is None and c_first is None:
        raise RosterError("Không tìm thấy cột họ tên")

    seen: set[str] = set()
    for row in rows[header_idx + 1 :]:
        row = row + [""] * (len(keys) - len(row))
        code = row[c_code].strip()
        if not code or not re.fullmatch(r"[A-Za-z0-9_.-]{3,50}", code) or code in seen:
            continue
        if c_full is not None:
            full = row[c_full]
        else:
            assert c_first is not None
            full = _norm(f"{row[c_last] if c_last is not None else ''} {row[c_first]}")
        if not full:
            continue
        seen.add(code)
        out.students.append(
            RosterStudent(
                student_code=code,
                full_name=full,
                birth_date=(row[c_dob] or None) if c_dob is not None else None,
                admin_class=(row[c_cls] or None) if c_cls is not None else None,
            )
        )
    if not out.students:
        raise RosterError("File không có sinh viên nào")
    out.semester_end = estimate_semester_end(out.semester)
    return out


def generate_password() -> str:
    alphabet = string.ascii_letters + string.digits
    return "".join(secrets.choice(alphabet) for _ in range(10))


@dataclass
class ImportedAccount:
    student_code: str
    full_name: str
    login: str
    password: str | None  # None when the account already existed
    email: str | None = None


def import_roster(
    db: Session,
    roster: ParsedRoster,
    *,
    lecturer_id: int,
    course_code: str,
    name: str,
    semester: str,
    semester_end: date,
) -> tuple[Class, list[ImportedAccount]]:
    """Create the class, missing student accounts and enrollments. Caller commits."""
    domain = get_settings().student_email_domain
    cls = Class(
        course_code=course_code,
        name=name,
        semester=semester,
        semester_end=semester_end,
        lecturer_id=lecturer_id,
    )
    db.add(cls)
    db.flush()

    codes = [s.student_code for s in roster.students]
    existing = {
        s.student_code: s
        for s in db.scalars(select(Student).where(Student.student_code.in_(codes)))
    }
    accounts: list[ImportedAccount] = []
    for s in roster.students:
        student = existing.get(s.student_code)
        password = None
        if student is None:
            password = generate_password()
            user = User(
                email=f"{s.student_code.lower()}@{domain}",
                password_hash=hash_password(password),
                full_name=s.full_name,
                role=Role.STUDENT,
                must_change_password=True,
            )
            db.add(user)
            db.flush()
            student = Student(user_id=user.id, student_code=s.student_code, full_name=s.full_name)
            db.add(student)
            db.flush()
        db.add(Enrollment(class_id=cls.id, student_id=student.id))
        accounts.append(
            ImportedAccount(
                student_code=s.student_code,
                full_name=student.full_name,
                login=s.student_code,
                password=password,
            )
        )
    db.flush()
    return cls, accounts


class AddStudentError(ValueError):
    pass


def add_student(
    db: Session,
    cls: Class,
    *,
    student_code: str,
    full_name: str,
    email: str | None,
    actor_id: int,
) -> ImportedAccount:
    """Enroll one student in an existing class, creating the account if needed. Caller commits.

    A lecturer may set the email of a *new* account only: changing an existing account's email
    would let anyone who can add students take over that account through Google sign-in.
    """
    code = student_code.strip()
    email = email.strip().lower() if email else None
    student = db.scalar(select(Student).where(func.lower(Student.student_code) == code.lower()))
    password = None
    if student is None:
        login_email = email or f"{code.lower()}@{get_settings().student_email_domain}"
        if db.scalar(select(User.id).where(User.email == login_email)) is not None:
            raise AddStudentError("Email này đã thuộc về một tài khoản khác")
        password = generate_password()
        user = User(
            email=login_email,
            password_hash=hash_password(password),
            full_name=full_name.strip(),
            role=Role.STUDENT,
            must_change_password=True,
        )
        db.add(user)
        db.flush()
        student = Student(user_id=user.id, student_code=code, full_name=full_name.strip())
        db.add(student)
        db.flush()
    elif email and student.user.email != email:
        raise AddStudentError(
            f"Sinh viên {student.student_code} đã có tài khoản với email khác. "
            "Thêm vào lớp không kèm email, rồi để sinh viên tự liên kết Google."
        )
    enrolled = db.get(Enrollment, (cls.id, student.id))
    if enrolled is not None:
        raise AddStudentError(f"Sinh viên {student.student_code} đã có trong lớp")
    db.add(Enrollment(class_id=cls.id, student_id=student.id))
    db.flush()
    audit(
        db,
        actor_id,
        "enroll",
        "class",
        cls.id,
        after={"student_id": student.id, "created_account": password is not None},
    )
    return ImportedAccount(
        student_code=student.student_code,
        full_name=student.full_name,
        login=student.student_code,
        password=password,
        email=student.user.email,
    )
