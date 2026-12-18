"""Attendance reports (Excel)."""

from __future__ import annotations

import io

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import AttendanceRecord, Class, ClassSession
from app.services import attendance_service

STATUS_LABELS = {
    "present": "Có mặt",
    "late": "Trễ",
    "absent": "Vắng",
    "excused": "Có phép",
    "left_early": "Về sớm",
}
SUMMARY_STATUSES = ["present", "late", "absent", "excused", "left_early"]

# Spreadsheet apps run a cell starting with one of these as a formula. Names and codes come
# from uploaded roster files, so a name like "=HYPERLINK(...)" must stay plain text.
_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def safe_cell(value: object) -> object:
    if isinstance(value, str) and value.startswith(_FORMULA_PREFIXES):
        return "'" + value
    return value


def class_report_xlsx(db: Session, cls: Class) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font

    tz = get_settings().tz
    sessions = list(
        db.scalars(
            select(ClassSession)
            .where(ClassSession.class_id == cls.id)
            .order_by(ClassSession.started_at)
        )
    )
    students = attendance_service.roster(db, cls.id)
    records = {
        (r.session_id, r.student_id): r
        for r in db.scalars(
            select(AttendanceRecord).where(
                AttendanceRecord.session_id.in_([s.id for s in sessions] or [-1])
            )
        )
    }
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "Chuyen can"
    ws.append(
        ["Mã SV", "Họ tên"]
        + [s.started_at.astimezone(tz).strftime("%d/%m %H:%M") for s in sessions]
        + [STATUS_LABELS[k] for k in SUMMARY_STATUSES]
    )
    for cell in ws[1]:
        cell.font = Font(bold=True)
    for st in students:
        statuses = [
            records[(s.id, st.id)].status if (s.id, st.id) in records else "" for s in sessions
        ]
        ws.append(
            [safe_cell(st.student_code), safe_cell(st.full_name)]
            + [STATUS_LABELS.get(x, "") for x in statuses]
            + [statuses.count(k) for k in SUMMARY_STATUSES]
        )
    ws.freeze_panes = "C2"
    ws.column_dimensions["A"].width = 14
    ws.column_dimensions["B"].width = 28
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def class_stats(
    db: Session, cls: Class
) -> tuple[list[tuple[ClassSession, dict[str, int]]], list[tuple[int, str, str, dict[str, int]]]]:
    """Per-session status counts and per-student totals (closed sessions only, so open
    sessions in progress do not count everybody absent)."""
    sessions = list(
        db.scalars(
            select(ClassSession)
            .where(ClassSession.class_id == cls.id, ClassSession.status == "closed")
            .order_by(ClassSession.started_at)
        )
    )
    per_session: dict[int, dict[str, int]] = {
        s.id: dict.fromkeys(SUMMARY_STATUSES, 0) for s in sessions
    }
    per_student: dict[int, dict[str, int]] = {}
    for rec in db.scalars(
        select(AttendanceRecord).where(
            AttendanceRecord.session_id.in_([s.id for s in sessions] or [-1])
        )
    ):
        if rec.status in per_session[rec.session_id]:
            per_session[rec.session_id][rec.status] += 1
        counts = per_student.setdefault(rec.student_id, dict.fromkeys(SUMMARY_STATUSES, 0))
        if rec.status in counts:
            counts[rec.status] += 1
    empty = dict.fromkeys(SUMMARY_STATUSES, 0)
    students = [
        (st.id, st.student_code, st.full_name, per_student.get(st.id, dict(empty)))
        for st in attendance_service.roster(db, cls.id)
    ]
    return [(s, per_session[s.id]) for s in sessions], students
