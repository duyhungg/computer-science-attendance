import io
from datetime import date

from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.services.roster_import import estimate_semester_end, parse_roster
from tests.conftest import login

# Fictional students in the layout of a university "DANH SÁCH ĐIỂM DANH" export.
ROWS = [
    ["TRƯỜNG ĐẠI HỌC X"],
    [],
    [None, None, "DANH SÁCH ĐIỂM DANH"],
    [None, None, "Học kỳ: HK01 - Năm học: 2026-2027"],
    ["Môn học/Nhóm: Thị giác máy tính (COVI530418) - Nhóm 01"],
    ["CBGD: Nguyễn Văn A(1234)"],
    [],
    ["TT", "Mã SV", None, "Họ và tên lót", "Tên", "Ngày sinh", "Tên lớp", "Nhóm"],
    [1, "2600001", None, "Trần Thị ", "Bình", "01/02/2004", "KMT26B", None],
    [2, 2600002, None, "Lê  Văn", "Cường", "03/04/2004", "KMT26B", None],
    [3, None, None, "Dòng", "Trống", None, None, None],
    [4, "2600001", None, "Trùng", "Mã", None, None, None],
]


def roster_xlsx() -> bytes:
    wb = Workbook()
    ws = wb.active
    for r in ROWS:
        ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_parse_roster_layout() -> None:
    r = parse_roster(roster_xlsx(), "ds.xlsx")
    assert r.course_code == "COVI530418"
    assert r.name == "Thị giác máy tính - Nhóm 01"
    assert r.semester == "HK01 2026-2027"
    assert r.semester_end == date(2027, 1, 31)
    assert r.lecturer_name == "Nguyễn Văn A"
    assert [(s.student_code, s.full_name) for s in r.students] == [
        ("2600001", "Trần Thị Bình"),
        ("2600002", "Lê Văn Cường"),
    ]
    assert estimate_semester_end("HK02 2026-2027") == date(2027, 6, 30)


def test_import_creates_class_accounts_and_student_can_login(
    client: TestClient, admin_headers
) -> None:
    files = {"file": ("ds.xlsx", roster_xlsx())}
    prev = client.post("/api/v1/classes/import/preview", files=files, headers=admin_headers)
    assert prev.status_code == 200, prev.text
    p = prev.json()
    assert len(p["students"]) == 2 and p["semester_end"] == "2027-01-31"

    form = {
        "course_code": p["course_code"],
        "name": p["name"],
        "semester": p["semester"],
        "semester_end": p["semester_end"],
    }
    res = client.post("/api/v1/classes/import", files=files, data=form, headers=admin_headers)
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["created"] == 2 and body["existing"] == 0
    class_id = body["class"]["id"]
    roster = client.get(f"/api/v1/classes/{class_id}/roster", headers=admin_headers).json()
    assert {s["student_code"] for s in roster} == {"2600001", "2600002"}

    acc = body["accounts"][0]
    assert acc["created"] is True and "password" not in acc  # Google sign-in (ADR 0006)
    h = login(client, acc["student_code"])
    me = client.get("/api/v1/auth/me", headers=h).json()
    assert me["student_code"] == "2600001" and me["role"] == "student"
    assert client.get("/api/v1/students/me/attendance", headers=h).status_code == 200

    # Importing again into a new class reuses the accounts
    again = client.post("/api/v1/classes/import", files=files, data=form, headers=admin_headers)
    assert again.json()["created"] == 0 and again.json()["existing"] == 2
    assert not any(a["created"] for a in again.json()["accounts"])


def test_import_rejects_bad_file(client: TestClient, admin_headers) -> None:
    files = {"file": ("ds.xlsx", b"not excel")}
    r = client.post("/api/v1/classes/import/preview", files=files, headers=admin_headers)
    assert r.status_code == 400
