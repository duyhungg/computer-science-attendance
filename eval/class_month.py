"""Build a month of attendance for one synthetic class: 60 students, 2 meetings a week, 2 rounds.

    python eval/class_month.py --out ../attendance-testdata/class60-month
    python eval/run_month.py --data ../attendance-testdata/class60-month

Faces come from DigiFace-1M (computer-generated, no real people; see eval/synthetic.py for the
licence). Keep the output OUTSIDE the repository: it is a dataset, not code (CLAUDE.md §6, §8).

What is in the folder:
    roster.csv                       MSSV, name, email, has a face profile (importable in the app)
    gallery/<MSSV>/0..4.jpg          enrollment selfies (students without a face profile: none)
    sessions/<date>/round<k>/p<j>.jpg class photos, two overlapping shots per round
    ground_truth.json                who is really in each photo, and each student's true status

Each student follows a habit (regular, often late, often absent, leaves early), so the month has
present, late, absent and left-early cases, plus students who never enrolled their face and a few
visitors who are not in the class at all. Class photos vary in light, face size, head tilt and
partial occlusion (hand / mask), which makes them harder than eval/synthetic.py.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import random
import zipfile
from datetime import date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter
from synthetic import URL, RemoteFile, background, fetch_member, selfie

TZ = ZoneInfo("Asia/Ho_Chi_Minh")
GALLERY_IMAGES = 5

# habit -> (how many students, P(present), P(late), P(left early)); the rest is absent.
HABITS: dict[str, tuple[int, float, float, float]] = {
    "regular": (40, 0.92, 0.04, 0.02),
    "often_late": (8, 0.55, 0.35, 0.0),
    "often_absent": (6, 0.45, 0.05, 0.0),
    "leaves_early": (3, 0.55, 0.0, 0.35),
    "no_face_profile": (3, 0.9, 0.05, 0.0),  # in class, but never enrolled a face
}

FAMILY = [
    "Nguyễn",
    "Trần",
    "Lê",
    "Phạm",
    "Hoàng",
    "Huỳnh",
    "Phan",
    "Vũ",
    "Võ",
    "Đặng",
    "Bùi",
    "Đỗ",
]
MIDDLE = [
    "Văn",
    "Thị",
    "Minh",
    "Ngọc",
    "Quốc",
    "Thanh",
    "Gia",
    "Hoài",
    "Đức",
    "Bảo",
    "Thu",
    "Anh",
]
GIVEN = [
    "An", "Bình", "Châu", "Dũng", "Giang", "Hà", "Hải", "Hiếu", "Hoa", "Hùng", "Khánh", "Lan",
    "Linh", "Long", "Mai", "Nam", "Ngân", "Nhi", "Phúc", "Quân", "Quyên", "Sơn", "Tâm", "Thảo",
    "Thắng", "Trang", "Trí", "Tú", "Uyên", "Vy", "Yến", "Khoa", "Duy", "Hưng", "Phong", "My",
]  # fmt: skip


def fake_name(rng: random.Random, used: set[str]) -> str:
    while True:
        name = f"{rng.choice(FAMILY)} {rng.choice(MIDDLE)} {rng.choice(GIVEN)}"
        if name not in used:
            used.add(name)
            return name


def pick_status(habit: str, rng: random.Random) -> str:
    _, p_present, p_late, p_left = HABITS[habit]
    x = rng.random()
    if x < p_present:
        return "present"
    if x < p_present + p_late:
        return "late"
    if x < p_present + p_late + p_left:
        return "left_early"
    return "absent"


def class_face(
    face: Image.Image, size: int, row: int, rng: random.Random
) -> Image.Image:
    """One face as it looks in a class photo: tilted, sometimes partly hidden, blurrier at the back."""
    f = face.rotate(
        rng.uniform(-12, 12),
        resample=Image.Resampling.BICUBIC,
        fillcolor=(128, 128, 128),
    )
    f = f.resize((size, size), Image.Resampling.BICUBIC)
    if rng.random() < 0.08:  # a hand or a mask over the lower face
        d = ImageDraw.Draw(f)
        top = int(size * rng.uniform(0.6, 0.72))
        shade = tuple(rng.randint(40, 200) for _ in range(3))
        d.rectangle([int(size * 0.15), top, int(size * 0.85), size], fill=shade)
    if row == 0:
        f = f.filter(ImageFilter.GaussianBlur(rng.uniform(0.6, 1.2)))
    return f


def class_photo(faces: list[Image.Image], rng: random.Random) -> Image.Image:
    """Rows of faces, small at the back, large at the front, in uneven light (phone, 3000x2000)."""
    w, h = 3000, 2000
    canvas = background(w, h, rng)
    order = faces[:]
    rng.shuffle(order)
    n_rows = 5 if len(order) > 24 else 4
    per_row = int(np.ceil(len(order) / n_rows))
    rows = [order[i : i + per_row] for i in range(0, len(order), per_row)]
    y = 60
    for r, row in enumerate(rows):
        size = int(64 + r * (120 / max(1, len(rows) - 1)))
        gap = (w - len(row) * size) // (len(row) + 1)
        x = gap
        for face in row:
            jitter = rng.randint(-gap // 4, gap // 4) if gap > 8 else 0
            canvas.paste(
                class_face(face, size, r, rng),
                (max(0, x + jitter), y + rng.randint(-12, 12)),
            )
            x += size + gap
        y += size + 150
    canvas = ImageEnhance.Brightness(canvas).enhance(rng.uniform(0.7, 1.15))
    canvas = ImageEnhance.Contrast(canvas).enhance(rng.uniform(0.8, 1.1))
    arr = np.asarray(canvas, dtype=np.float32)
    arr += np.random.default_rng(rng.randint(0, 1 << 30)).normal(0, 4, arr.shape)
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--out", type=Path, required=True, help="output folder (outside the repo)"
    )
    ap.add_argument(
        "--start", type=date.fromisoformat, default=date(2026, 11, 2), help="a Monday"
    )
    ap.add_argument("--weeks", type=int, default=4)
    ap.add_argument(
        "--weekdays", default="1,3", help="0=Monday; default Tuesday and Thursday"
    )
    ap.add_argument(
        "--strangers", type=int, default=15, help="visitors never in the class"
    )
    ap.add_argument("--seed", type=int, default=2026)
    ap.add_argument("--url", default=URL)
    args = ap.parse_args()
    rng = random.Random(args.seed)
    out: Path = args.out.resolve()
    if out.exists() and any(out.iterdir()):
        raise SystemExit(f"{out} is not empty: choose a new folder")
    repo = Path(__file__).resolve().parent.parent
    if out.is_relative_to(repo) and not out.is_relative_to(repo / "eval" / "images"):
        raise SystemExit(
            "Write the dataset outside the repository (or under eval/images/)"
        )

    n_students = sum(n for n, *_ in HABITS.values())
    print(f"Reading the zip index of {args.url} ...")
    remote = RemoteFile(args.url)
    zf = zipfile.ZipFile(remote)  # type: ignore[arg-type]
    subjects: dict[str, list[str]] = {}
    for name in zf.namelist():
        parts = name.strip("/").split("/")
        if name.endswith(".png") and len(parts) >= 2:
            subjects.setdefault(parts[-2], []).append(name)
    ids = sorted(s for s, files in subjects.items() if len(files) >= 40)
    picked = rng.sample(ids, n_students + args.strangers)
    people, strangers = picked[:n_students], picked[n_students:]

    # The class: realistic student codes and Vietnamese names (all invented).
    students = []
    used: set[str] = set()
    i = 0
    for habit, (count, *_) in HABITS.items():
        for _ in range(count):
            code = f"2611{i + 1:04d}"
            students.append(
                {
                    "code": code,
                    "name": fake_name(rng, used),
                    "email": f"{code}@student.example.edu.vn",
                    "habit": habit,
                    "has_face": habit != "no_face_profile",
                    "subject": people[i],
                }
            )
            i += 1
    rng.shuffle(students)

    def renders(subject: str) -> list[str]:
        return sorted(subjects[subject], key=lambda n: int(Path(n).stem))

    # First renders are plain (selfies); the rest (pose, glasses, hats) appear in class.
    spare = {s["subject"]: renders(s["subject"])[GALLERY_IMAGES:] for s in students}
    spare.update({s: renders(s) for s in strangers})

    weekdays = [int(x) for x in args.weekdays.split(",")]
    days = [
        args.start + timedelta(weeks=w, days=d)
        for w in range(args.weeks)
        for d in sorted(weekdays)
    ]
    start_at, round_at = time(18, 0), [time(18, 5), time(19, 30)]

    sessions = []
    plan: list[tuple[Path, list[str]]] = []  # photo -> image names of the faces in it
    for day in days:
        truth = {s["code"]: pick_status(s["habit"], rng) for s in students}
        by_code = {s["code"]: s for s in students}
        rounds = []
        for k, at in enumerate(round_at, start=1):
            here = [
                c
                for c, st in truth.items()
                if st == "present"
                or (st == "late" and k == 2)
                or (st == "left_early" and k == 1)
            ]
            visitors = rng.sample(strangers, rng.randint(1, 3))
            everyone = here + visitors
            rng.shuffle(everyone)
            half = len(everyone) // 2
            overlap = max(4, len(everyone) // 6)  # people both shots catch
            shots = [everyone[: half + overlap // 2], everyone[half - overlap // 2 :]]
            photos = []
            for j, group in enumerate(shots, start=1):
                rel = Path("sessions") / day.isoformat() / f"round{k}" / f"p{j}.jpg"
                faces = [
                    rng.choice(spare[by_code[c]["subject"] if c in by_code else c])
                    for c in group
                ]
                plan.append((rel, faces))
                photos.append(
                    {
                        "file": rel.as_posix(),
                        "students": sorted(c for c in group if c in by_code),
                        "strangers": sum(1 for c in group if c not in by_code),
                    }
                )
            rounds.append(
                {
                    "round_no": k,
                    "taken_at": datetime.combine(day, at, TZ).isoformat(),
                    "photos": photos,
                }
            )
        sessions.append(
            {
                "date": day.isoformat(),
                "started_at": datetime.combine(day, start_at, TZ).isoformat(),
                "rounds": rounds,
                "status": dict(sorted(truth.items())),
            }
        )
        counts = {
            st: list(truth.values()).count(st)
            for st in ("present", "late", "left_early", "absent")
        }
        print(f"{day}: {counts}")

    gallery_names = {
        s["subject"]: renders(s["subject"])[:GALLERY_IMAGES]
        for s in students
        if s["has_face"]
    }
    needed = sorted(
        {n for ns in gallery_names.values() for n in ns}
        | {n for _, ns in plan for n in ns}
    )
    blobs: dict[str, bytes] = {}
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=16) as pool:
        for name, data in zip(
            needed,
            pool.map(lambda n: fetch_member(args.url, zf.getinfo(n)), needed),
            strict=True,
        ):
            blobs[name] = data
    print(
        f"fetched {len(needed)} face images ({sum(map(len, blobs.values())) / 1e6:.1f} MB)"
    )

    def load(name: str) -> Image.Image:
        return Image.open(io.BytesIO(blobs[name])).convert("RGB")

    out.mkdir(parents=True, exist_ok=True)
    for s in students:
        if s["has_face"]:
            folder = out / "gallery" / s["code"]
            folder.mkdir(parents=True)
            for k, name in enumerate(gallery_names[s["subject"]]):
                selfie(load(name), rng).save(folder / f"{k}.jpg", quality=92)
    for rel, faces in plan:
        (out / rel).parent.mkdir(parents=True, exist_ok=True)
        class_photo([load(n) for n in faces], rng).save(out / rel, quality=85)

    with (out / "roster.csv").open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["MSSV", "Họ và tên", "Email", "Có hồ sơ khuôn mặt"])
        for s in sorted(students, key=lambda s: s["code"]):
            w.writerow(
                [s["code"], s["name"], s["email"], "có" if s["has_face"] else "không"]
            )
    truth_doc = {
        "class": {
            "name": "Thị giác máy tính (dữ liệu tổng hợp)",
            "course_code": "CV2026",
            "schedule": "Thứ 3 và thứ 5, 18:00–20:30; lượt 1 lúc 18:05, lượt 2 lúc 19:30",
            "late_after_minutes": 10,
            "detect_left_early": True,
        },
        "students": [
            {k: s[k] for k in ("code", "name", "email", "habit", "has_face")}
            for s in sorted(students, key=lambda s: s["code"])
        ],
        "sessions": sessions,
    }
    (out / "ground_truth.json").write_text(
        json.dumps(truth_doc, ensure_ascii=False, indent=1) + "\n"
    )
    (out / "SOURCE.txt").write_text(
        "Synthetic faces from DigiFace-1M (Microsoft), Research Use of Data Agreement v1.0:\n"
        "non-commercial research only. https://github.com/microsoft/DigiFace1M\n"
        "Names, student codes and emails are invented.\n"
    )
    print(
        f"done: {len(students)} students, {len(sessions)} sessions, {len(plan)} photos -> {out}"
    )


if __name__ == "__main__":
    main()
