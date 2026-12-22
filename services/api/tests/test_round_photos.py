"""Photos of a round: several at once, previews and the lecturer's view of them."""

import io
import threading
import time

from PIL import Image
from sqlalchemy import select

from app.core.db import get_sessionmaker
from app.models import (
    AttendanceRound,
    AuditLog,
    Detection,
    FaceProfile,
    RoundMark,
    SessionPhoto,
)
from app.services import recognition
from app.services.photo_images import PREVIEW_MAX_SIDE, face_sheet, preview_key
from app.storage import get_storage
from face_ai import get_engine
from tests.conftest import login
from tests.test_flow import API, BLUE, GREEN, RED, enroll, setup_class, upload


def open_round(client, gv, class_id: int) -> int:
    sess = client.post(f"{API}/classes/{class_id}/sessions", headers=gv, json={}).json()
    return client.post(f"{API}/sessions/{sess['id']}/rounds", headers=gv).json()["id"]


class HeldEngine:
    """The fake engine, but detection waits until the test lets it go."""

    model_version = "fake-1"

    def __init__(self) -> None:
        self.started = threading.Semaphore(0)
        self.go = threading.Event()
        self.analysed = 0

    def analyze(self, image, *, single_face: bool = False):
        self.analysed += 1
        self.started.release()
        assert self.go.wait(20)
        return get_engine("fake").analyze(image, single_face=single_face)


def test_uploads_and_other_workers_do_not_wait_for_detection(
    client, admin_headers, monkeypatch
) -> None:
    class_id, gv = setup_class(client, admin_headers)
    enroll(client, 1, RED)
    enroll(client, 2, GREEN)
    round_id = open_round(client, gv, class_id)
    monkeypatch.setattr("app.api.lecturer.enqueue", lambda *_a: None)
    eng = HeldEngine()
    monkeypatch.setattr(recognition, "engine", lambda: eng)

    def worker() -> threading.Thread:
        t = threading.Thread(target=recognition.process_round, args=(round_id,))
        t.start()
        return t

    upload(client, gv, round_id, [RED])
    workers = [worker()]
    assert eng.started.acquire(timeout=10)
    try:
        # The first photo is being detected: the second upload still goes straight through...
        t0 = time.monotonic()
        upload(client, gv, round_id, [GREEN])
        assert time.monotonic() - t0 < 3
        # ...and a second worker takes that photo instead of waiting for the round.
        workers.append(worker())
        assert eng.started.acquire(timeout=10)
        res = client.get(f"{API}/rounds/{round_id}/result", headers=gv).json()
        assert res["round"]["status"] == "processing"
    finally:
        eng.go.set()
        for t in workers:
            t.join(20)
    assert eng.analysed == 2  # each photo once
    res = client.get(f"{API}/rounds/{round_id}/result", headers=gv).json()
    assert res["round"]["status"] == "review"
    assert len(res["proposed_present_ids"]) == 2
    assert [d["decision"] for d in res["detections"]] == ["matched", "matched"]


def test_failed_job_leaves_photos_of_other_workers_alone(
    client, admin_headers, monkeypatch
) -> None:
    class_id, gv = setup_class(client, admin_headers)
    round_id = open_round(client, gv, class_id)
    monkeypatch.setattr("app.api.lecturer.enqueue", lambda *_a: None)
    upload(client, gv, round_id, [RED])
    upload(client, gv, round_id, [GREEN])
    other = get_sessionmaker()()
    held = recognition._claim_photo(other, round_id)
    assert held is not None
    held_id = held.id
    db = get_sessionmaker()()
    recognition._mark_round_failed(db, round_id)
    db.close()
    other.rollback()
    other.close()
    db = get_sessionmaker()()
    status = {p.id: p.status for p in db.scalars(select(SessionPhoto))}
    assert status.pop(held_id) == "pending" and list(status.values()) == ["failed"]
    assert db.get(AttendanceRound, round_id).status == "processing"  # type: ignore[union-attr]
    db.close()


def test_preview_is_small_private_and_deleted_with_the_photo(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    round_id = open_round(client, gv, class_id)
    buf = io.BytesIO()
    Image.new("RGB", (3000, 2000), RED).save(buf, format="JPEG")
    files = {"file": ("class.jpg", buf.getvalue(), "image/jpeg")}
    assert (
        client.post(f"{API}/rounds/{round_id}/photos", headers=gv, files=files).status_code == 202
    )
    photo = client.get(f"{API}/rounds/{round_id}/result", headers=gv).json()["photos"][0]

    def size(url: str) -> tuple[int, int]:
        r = client.get(url, headers=gv)
        assert r.status_code == 200 and r.headers["cache-control"].startswith("private")
        return Image.open(io.BytesIO(r.content)).size

    assert size(photo["url"]) == (3000, 2000)
    assert max(size(photo["preview_url"])) == PREVIEW_MAX_SIDE

    # Another lecturer and students get neither copy.
    client.post(
        f"{API}/admin/users",
        headers=admin_headers,
        json={"email": "gv2@school.edu", "full_name": "Cô B", "role": "lecturer"},
    )
    for who in ("gv2@school.edu", "sv1@school.edu"):
        assert client.get(photo["preview_url"], headers=login(client, who)).status_code == 403

    # Photos taken before previews existed show their original.
    db = get_sessionmaker()()
    row = db.scalars(select(SessionPhoto)).one()
    row.has_preview = False
    key = row.storage_key
    db.commit()
    assert key is not None
    assert size(photo["preview_url"]) == (3000, 2000)

    row.expires_at = row.uploaded_at
    db.commit()
    db.close()
    assert recognition.cleanup_expired()["photos"] == 1
    root = get_storage().root  # type: ignore[attr-defined]
    assert not (root / key).exists() and not (root / preview_key(key)).exists()


def test_lecturer_names_and_rejects_faces(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    ids = {
        s["student_code"]: s["id"]
        for s in client.get(f"{API}/classes/{class_id}/roster", headers=gv).json()
    }
    s1, s2 = ids["SV001"], ids["SV002"]
    enroll(client, 1, RED)
    round_id = open_round(client, gv, class_id)
    upload(client, gv, round_id, [RED, GREEN, BLUE])
    db = get_sessionmaker()()
    red, green, blue = db.scalars(select(Detection).order_by(Detection.id))
    red.decision = "review"  # as if the score had landed between the thresholds
    red_id, green_id, blue_id = red.id, green.id, blue.id
    db.commit()
    db.close()

    def confirm(present: list[int], faces: list[tuple[int, int | None]]):
        body = {
            "present_student_ids": present,
            "faces": [{"detection_id": d, "student_id": s} for d, s in faces],
        }
        return client.post(f"{API}/rounds/{round_id}/confirm", headers=gv, json=body)

    assert confirm([s2], [(999, s2)]).status_code == 400  # not a face of this round
    assert confirm([s1], [(green_id, s2)]).status_code == 400  # named but not present
    assert confirm([s2], [(green_id, s2), (blue_id, s2)]).status_code == 400  # two faces

    # Student 1 is there, but the proposed face is somebody else; green is student 2.
    r = confirm([s1, s2], [(red_id, None), (green_id, s2)])
    assert r.status_code == 200, r.text
    db = get_sessionmaker()()
    marks = {m.student_id: m for m in db.scalars(select(RoundMark))}
    assert marks[s1].seen and marks[s1].detection_id is None and marks[s1].method == "manual"
    assert marks[s2].seen and marks[s2].detection_id == green_id and marks[s2].method == "manual"
    faces = {d.id: d for d in db.scalars(select(Detection))}
    assert faces[red_id].decision == "unknown" and faces[red_id].embedding is not None
    assert faces[green_id].decision == "matched" and faces[green_id].embedding is None
    assert faces[blue_id].decision == "unknown"
    # Neither the rejected face nor the named one goes into a profile.
    assert all(p.source == "enroll" for p in db.scalars(select(FaceProfile)))
    log = db.scalars(select(AuditLog).where(AuditLog.action == "confirm")).one()
    assert log.after["faces"] == [  # type: ignore[index]
        {"detection": red_id, "student": None},
        {"detection": green_id, "student": s2},
    ]
    db.close()


def test_face_sheet_is_for_the_class_lecturer_only(client, admin_headers) -> None:
    class_id, gv = setup_class(client, admin_headers)
    round_id = open_round(client, gv, class_id)
    upload(client, gv, round_id, [RED, GREEN])
    photo = client.get(f"{API}/rounds/{round_id}/result", headers=gv).json()["photos"][0]
    url = f"{API}/photos/{photo['id']}/faces"
    r = client.get(url, headers=gv)
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
    assert Image.open(io.BytesIO(r.content)).size == (1024, 128)
    client.post(
        f"{API}/admin/users",
        headers=admin_headers,
        json={"email": "gv2@school.edu", "full_name": "Cô B", "role": "lecturer"},
    )
    for who in ("gv2@school.edu", "sv1@school.edu"):
        assert client.get(url, headers=login(client, who)).status_code == 403


def test_face_sheet_has_one_tile_per_face() -> None:
    img = Image.new("RGB", (400, 200), (255, 255, 255))
    img.paste(RED, (0, 0, 60, 60))  # in the corner: the tile must stay inside the photo
    img.paste(BLUE, (300, 100, 360, 160))
    sheet = Image.open(io.BytesIO(face_sheet(img, [(0, 0, 60, 60), (300, 100, 360, 160)] * 5)))
    assert sheet.size == (1024, 256)
    corner = sheet.getpixel((30, 30))
    assert corner[0] > 150 and corner[1] < 60  # type: ignore[index]
    second = sheet.getpixel((128 + 64, 64))
    assert second[2] > 150 and second[0] < 60  # type: ignore[index]
