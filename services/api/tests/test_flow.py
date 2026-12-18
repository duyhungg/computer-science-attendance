from datetime import date, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.db import get_sessionmaker
from app.models import Detection, EnrollmentJob, FaceProfile, SessionPhoto
from app.services.recognition import cleanup_expired
from tests.conftest import login, png

RED, GREEN, BLUE, PURPLE, STRANGER = (
    (200, 0, 0),
    (0, 160, 0),
    (0, 0, 200),
    (120, 0, 120),
    (10, 200, 200),
)
API = "/api/v1"


def setup_class(client: TestClient, admin: dict[str, str], semester_end: date | None = None):
    r = client.post(
        f"{API}/admin/users",
        headers=admin,
        json={
            "email": "gv@school.edu",
            "password": "lecturer-123",
            "full_name": "Thầy A",
            "role": "lecturer",
        },
    )
    assert r.status_code == 201, r.text
    lecturer_id = r.json()["id"]
    codes = []
    for i in range(1, 5):
        code = f"SV00{i}"
        r = client.post(
            f"{API}/admin/users",
            headers=admin,
            json={
                "email": f"sv{i}@school.edu",
                "password": "student-123",
                "full_name": f"Sinh viên {i}",
                "role": "student",
                "student_code": code,
            },
        )
        assert r.status_code == 201, r.text
        codes.append(code)
    r = client.post(
        f"{API}/admin/classes",
        headers=admin,
        json={
            "course_code": "CS101",
            "name": "Nhập môn lập trình",
            "semester": "2026-1",
            "semester_end": str(semester_end or date.today() + timedelta(days=90)),
            "lecturer_id": lecturer_id,
            "late_after_minutes": 0,
        },
    )
    assert r.status_code == 201, r.text
    class_id = r.json()["id"]
    r = client.post(
        f"{API}/admin/classes/{class_id}/enrollments",
        headers=admin,
        json={"student_codes": codes + ["SV999"]},
    )
    assert r.json() == {"added": 4, "not_found": ["SV999"]}
    return class_id, login(client, "gv@school.edu", "lecturer-123")


def enroll(client: TestClient, i: int, colour: tuple[int, int, int]) -> dict[str, str]:
    h = login(client, f"sv{i}@school.edu", "student-123")
    assert client.post(f"{API}/students/me/consent", headers=h).status_code == 201
    files = [("files", (f"{n}.png", png([colour]), "image/png")) for n in range(3)]
    r = client.post(f"{API}/students/me/face-enrollment", headers=h, files=files)
    assert r.status_code == 202, r.text
    status = client.get(f"{API}/students/me/face-enrollment", headers=h).json()
    assert status["enrolled"] and status["profiles"] == 3, status
    assert status["last_job"]["status"] == "done"
    return h


def enroll_status(client: TestClient, h: dict[str, str], files) -> dict:
    r = client.post(f"{API}/students/me/face-enrollment", headers=h, files=files)
    assert r.status_code == 202, r.text
    return client.get(f"{API}/students/me/face-enrollment", headers=h).json()


def upload(client: TestClient, h: dict[str, str], round_id: int, colours) -> None:
    r = client.post(
        f"{API}/rounds/{round_id}/photos",
        headers=h,
        files={"file": ("class.png", png(colours), "image/png")},
    )
    assert r.status_code == 202, r.text


def test_full_flow_with_late_student_and_late_enrollment(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    ids = {
        s["student_code"]: s["id"]
        for s in client.get(f"{API}/classes/{class_id}/roster", headers=gv).json()
    }
    s1, s2, s3, s4 = ids["SV001"], ids["SV002"], ids["SV003"], ids["SV004"]
    enroll(client, 1, RED)
    enroll(client, 2, GREEN)
    enroll(client, 3, BLUE)
    # student 4 has NOT enrolled yet

    roster = client.get(f"{API}/classes/{class_id}/roster", headers=gv).json()
    assert [r["has_face"] for r in roster] == [True, True, True, False]

    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    r1 = client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv).json()
    assert r1["round_no"] == 1
    upload(client, gv, r1["id"], [RED, GREEN, PURPLE, STRANGER])

    res = client.get(f"{API}/rounds/{r1['id']}/result", headers=gv).json()
    assert res["round"]["status"] == "review"
    assert res["proposed_present_ids"] == sorted([s1, s2])
    assert len(res["detections"]) == 4
    assert sum(d["decision"] == "unknown" for d in res["detections"]) == 2

    r = client.post(
        f"{API}/rounds/{r1['id']}/confirm", headers=gv, json={"present_student_ids": [s1, s2]}
    )
    assert r.status_code == 200, r.text

    # Round 2: student 3 arrives late.
    r2 = client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv).json()
    upload(client, gv, r2["id"], [RED, GREEN, BLUE])
    res2 = client.get(f"{API}/rounds/{r2['id']}/result", headers=gv).json()
    assert res2["proposed_present_ids"] == sorted([s1, s2, s3])
    assert res2["previously_seen_ids"] == sorted([s1, s2])
    client.post(
        f"{API}/rounds/{r2['id']}/confirm", headers=gv, json={"present_student_ids": [s1, s2, s3]}
    )

    att = {
        a["student_id"]: a
        for a in client.get(f"{API}/sessions/{sess['id']}/attendance", headers=gv).json()
    }
    assert att[s1]["status"] == "present"
    assert att[s3]["status"] == "late" and att[s3]["first_seen_round_no"] == 2
    assert att[s4]["status"] == "absent"

    # Student 4 enrolls late; their face (PURPLE) was in round 1.
    enroll(client, 4, PURPLE)
    sugs = client.get(f"{API}/sessions/{sess['id']}/suggestions", headers=gv).json()
    assert len(sugs) == 1 and sugs[0]["student_id"] == s4 and sugs[0]["round_id"] == r1["id"]
    # Not applied until the lecturer accepts.
    att = {
        a["student_id"]: a
        for a in client.get(f"{API}/sessions/{sess['id']}/attendance", headers=gv).json()
    }
    assert att[s4]["status"] == "absent"
    r = client.post(
        f"{API}/suggestions/{sugs[0]['id']}/decision", headers=gv, json={"accept": True}
    )
    assert r.status_code == 200
    att = {
        a["student_id"]: a
        for a in client.get(f"{API}/sessions/{sess['id']}/attendance", headers=gv).json()
    }
    assert att[s4]["status"] == "present"

    # Manual override wins and is audited.
    r = client.patch(
        f"{API}/sessions/{sess['id']}/attendance",
        headers=gv,
        json={"items": [{"student_id": s2, "status": "excused", "note": "Giấy xin phép"}]},
    )
    att = {a["student_id"]: a for a in r.json()}
    assert att[s2]["status"] == "excused" and att[s2]["overridden"]

    # Close; no more rounds, lecturer edits blocked.
    assert (
        client.post(f"{API}/sessions/{sess['id']}/close", headers=gv).json()["status"] == "closed"
    )
    assert client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv).status_code == 409
    r = client.patch(
        f"{API}/sessions/{sess['id']}/attendance",
        headers=gv,
        json={"items": [{"student_id": s1, "status": "absent"}]},
    )
    assert r.status_code == 409

    # Student sees own history and can appeal.
    h3 = login(client, "sv3@school.edu", "student-123")
    mine = client.get(f"{API}/students/me/attendance", headers=h3).json()
    assert mine[0]["status"] == "late"
    r = client.post(
        f"{API}/students/me/attendance/{sess['id']}/appeals",
        headers=h3,
        json={"reason": "Em vào lớp đúng giờ"},
    )
    assert r.status_code == 201

    # Excel report.
    r = client.get(f"{API}/classes/{class_id}/report.xlsx", headers=gv)
    assert r.status_code == 200 and r.content[:2] == b"PK"


def test_cannot_close_with_unconfirmed_round(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv)
    assert client.post(f"{API}/sessions/{sess['id']}/close", headers=gv).status_code == 409


def test_permissions(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    client.post(
        f"{API}/admin/users",
        headers=admin_headers,
        json={
            "email": "gv2@school.edu",
            "password": "lecturer-123",
            "full_name": "Cô B",
            "role": "lecturer",
        },
    )
    other = login(client, "gv2@school.edu", "lecturer-123")
    sv = login(client, "sv1@school.edu", "student-123")
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()

    assert client.get(f"{API}/classes/{class_id}/roster", headers=other).status_code == 403
    assert client.get(f"{API}/sessions/{sess['id']}/attendance", headers=other).status_code == 403
    assert client.post(f"{API}/sessions/{sess['id']}/rounds", headers=other).status_code == 403
    assert client.get(f"{API}/classes", headers=sv).status_code == 403
    assert client.post(f"{API}/admin/classes", headers=gv, json={}).status_code == 403
    assert client.get(f"{API}/classes").status_code == 401
    assert client.get(f"{API}/classes", headers=other).json() == []


def test_upload_rejects_non_images(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    rnd = client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv).json()
    r = client.post(
        f"{API}/rounds/{rnd['id']}/photos",
        headers=gv,
        files={"file": ("x.png", b"<?php echo 1; ?>", "image/png")},
    )
    assert r.status_code == 400


def test_enrollment_rules(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    h = login(client, "sv1@school.edu", "student-123")
    files = [("files", (f"{n}.png", png([RED]), "image/png")) for n in range(3)]
    # consent first
    assert (
        client.post(f"{API}/students/me/face-enrollment", headers=h, files=files).status_code == 403
    )
    client.post(f"{API}/students/me/consent", headers=h)
    # exactly one face per selfie (checked by the worker)
    bad = [("files", (f"{n}.png", png([RED, GREEN]), "image/png")) for n in range(3)]
    st = enroll_status(client, h, bad)
    assert st["last_job"]["status"] == "failed" and "đúng 1 khuôn mặt" in st["last_job"]["message"]
    assert not st["enrolled"]
    # same person in every selfie
    mixed = [
        ("files", (f"{n}.png", png([c]), "image/png")) for n, c in enumerate([RED, RED, GREEN])
    ]
    assert enroll_status(client, h, mixed)["last_job"]["status"] == "failed"
    # too few photos
    r = client.post(f"{API}/students/me/face-enrollment", headers=h, files=files[:2])
    assert r.status_code == 400
    st = enroll_status(client, h, files)
    assert st["enrolled"] and st["last_job"]["status"] == "done"
    # selfies are deleted from storage once embedded
    db = get_sessionmaker()()
    assert all(j.storage_keys == [] for j in db.scalars(select(EnrollmentJob)))
    db.close()
    # revoking consent deletes face data
    assert client.delete(f"{API}/students/me/consent", headers=h).status_code == 204
    db = get_sessionmaker()()
    assert db.scalars(select(FaceProfile)).all() == []
    db.close()


def test_retention_cleanup(client, admin_headers) -> None:
    class_id, gv = setup_class(
        client, admin_headers, semester_end=date.today() - timedelta(days=60)
    )
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    rnd = client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv).json()
    upload(client, gv, rnd["id"], [STRANGER])
    removed = cleanup_expired()
    assert removed == {"photos": 1, "embeddings": 1, "enrollment_jobs": 0}
    db = get_sessionmaker()()
    assert db.scalars(select(SessionPhoto)).one().storage_key is None
    assert db.scalars(select(Detection)).one().embedding is None
    db.close()
