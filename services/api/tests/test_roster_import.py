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
    h = login(client, acc["login"], acc["password"])  # log in with the student code
    me = client.get("/api/v1/auth/me", headers=h).json()
    assert me["student_code"] == "2600001" and me["role"] == "student"
    assert me["must_change_password"] is True

    # A generated password only opens /auth/*: everything else waits for a new password.
    blocked = client.get("/api/v1/students/me/attendance", headers=h)
    assert blocked.status_code == 403
    assert blocked.headers.get("X-Password-Change-Required") == "1"
    old_refresh = client.post(
        "/api/v1/auth/login", data={"username": acc["login"], "password": acc["password"]}
    ).json()["refresh_token"]
    wrong = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "nope-nope", "new_password": "my-new-pass-1"},
        headers=h,
    )
    assert wrong.status_code == 400
    changed = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": acc["password"], "new_password": "my-new-pass-1"},
        headers=h,
    )
    assert changed.status_code == 200, changed.text
    h = {"Authorization": f"Bearer {changed.json()['access_token']}"}
    assert client.get("/api/v1/students/me/attendance", headers=h).status_code == 200
    assert client.get("/api/v1/auth/me", headers=h).json()["must_change_password"] is False
    # Refresh tokens issued before the change are revoked.
    stale = client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh})
    assert stale.status_code == 401

    # Importing again into a new class reuses the accounts and does not reset passwords
    again = client.post("/api/v1/classes/import", files=files, data=form, headers=admin_headers)
    assert again.json()["created"] == 0 and again.json()["existing"] == 2
    assert all(a["password"] is None for a in again.json()["accounts"])


def test_import_rejects_bad_file(client: TestClient, admin_headers) -> None:
    files = {"file": ("ds.xlsx", b"not excel")}
    r = client.post("/api/v1/classes/import/preview", files=files, headers=admin_headers)
    assert r.status_code == 400
