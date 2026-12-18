"""Build a synthetic evaluation set from DigiFace-1M (computer-generated faces, no real people).

    python eval/synthetic.py                  # 40 students, 20 strangers, 8 rounds x 2 photos
    python eval/run.py --engine insightface   # then evaluate as usual

What it writes (all git-ignored, see .gitignore):
    eval/images/gallery/SYN001/0..4.jpg   "selfies" of each enrolled student
    eval/images/photos/r01-p1.jpg ...     composed class photos, 2 per round, overlapping
    eval/manifest.json                    photo -> students really in it
    eval/rounds.json                      round -> its photos (used to check ADR 0003)

Data source: DigiFace-1M by Microsoft (https://github.com/microsoft/DigiFace1M), licensed under the
Research Use of Data Agreement v1.0: non-commercial research only, keep this attribution, do not
redistribute without the licence. Only the needed images are fetched (HTTP range requests into the
remote zip), not the whole 2.9 GB archive.

Limits: faces are pasted onto a plain background, so lighting, occlusion and pose are easier than in
a real classroom. Use the numbers to compare versions of the pipeline, and pick production
thresholds on consented real class photos.
"""

from __future__ import annotations

import argparse
import io
import json
import random
import shutil
import urllib.request
import zipfile
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent
URL = (
    "https://facesyntheticspubwedata.z6.web.core.windows.net/wacv-2023/subjects_0-1999_72_imgs.zip"
)
GALLERY_IMAGES = 5
BLOCK = 64 * 1024  # one PNG is ~30 KB: small blocks keep random reads cheap


def fetch_member(url: str, info: zipfile.ZipInfo) -> bytes:
    """Download and decode one zip member with a single range request (thread-safe)."""
    # Local header is 30 bytes + name + extra; the extra field length may differ from the
    # central directory, so ask for a little more and parse the header.
    start = info.header_offset
    end = start + 30 + len(info.filename.encode()) + info.compress_size + 1024
    req = urllib.request.Request(url, headers={"Range": f"bytes={start}-{end}"})
    with urllib.request.urlopen(req, timeout=120) as r:
        raw = r.read()
    name_len = int.from_bytes(raw[26:28], "little")
    extra_len = int.from_bytes(raw[28:30], "little")
    data = raw[30 + name_len + extra_len :][: info.compress_size]
    if info.compress_type == zipfile.ZIP_STORED:
        return data
    if info.compress_type == zipfile.ZIP_DEFLATED:
        return zlib.decompress(data, -15)
    raise ValueError(f"unsupported compression {info.compress_type}")


class RemoteFile(io.RawIOBase):
    """Seekable read-only view of a URL, using HTTP range requests and a small block cache."""

    def __init__(self, url: str) -> None:
        self.url = url
        req = urllib.request.Request(url, method="HEAD")
        with urllib.request.urlopen(req, timeout=60) as r:
            self.size = int(r.headers["Content-Length"])
        self.pos = 0
        self.cache: dict[int, bytes] = {}
        self.fetched = 0

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return True

    def tell(self) -> int:
        return self.pos

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        base = {io.SEEK_SET: 0, io.SEEK_CUR: self.pos, io.SEEK_END: self.size}[whence]
        self.pos = max(0, base + offset)
        return self.pos

    def _get(self, start: int, end: int) -> bytes:
        req = urllib.request.Request(self.url, headers={"Range": f"bytes={start}-{end}"})
        with urllib.request.urlopen(req, timeout=120) as r:
            data: bytes = r.read()
        self.fetched += len(data)
        return data

    def _block(self, i: int) -> bytes:
        if i not in self.cache:
            start = i * BLOCK
            self.cache[i] = self._get(start, min(self.size, start + BLOCK) - 1)
            if len(self.cache) > 256:
                self.cache.pop(next(iter(self.cache)))
        return self.cache[i]

    def read(self, n: int = -1) -> bytes:
        if n is None or n < 0:
            n = self.size - self.pos
        n = min(n, self.size - self.pos)
        if n > 4 * BLOCK:  # e.g. the zip's central directory: one request
            data = self._get(self.pos, self.pos + n - 1)
            self.pos += len(data)
            return data
        out = bytearray()
        while n > 0:
            i, off = divmod(self.pos, BLOCK)
            chunk = self._block(i)[off : off + n]
            out += chunk
            self.pos += len(chunk)
            n -= len(chunk)
        return bytes(out)

    def readinto(self, b: bytearray) -> int:  # type: ignore[override]
        data = self.read(len(b))
        b[: len(data)] = data
        return len(data)


def background(w: int, h: int, rng: random.Random) -> Image.Image:
    """A plain classroom-ish backdrop: vertical gradient plus noise."""
    top = np.array([rng.randint(150, 210), rng.randint(150, 200), rng.randint(130, 190)], float)
    bottom = top * rng.uniform(0.55, 0.8)
    t = np.linspace(0, 1, h)[:, None, None]
    arr = (top * (1 - t) + bottom * t) * np.ones((1, w, 1))
    arr += np.random.default_rng(rng.randint(0, 1 << 30)).normal(0, 6, arr.shape)
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def selfie(face: Image.Image, rng: random.Random) -> Image.Image:
    canvas = background(480, 600, rng)
    f = face.resize((300, 300), Image.Resampling.BICUBIC)
    canvas.paste(f, (90, 130))
    return canvas


def class_photo(faces: list[Image.Image], rng: random.Random) -> Image.Image:
    """Rows of faces, smaller and blurrier towards the back, like a photo from the front."""
    w, h = 2400, 1500
    canvas = background(w, h, rng)
    order = faces[:]
    rng.shuffle(order)
    rows: list[list[Image.Image]] = []
    per_row = max(4, int(np.ceil(len(order) / 4)))
    for i in range(0, len(order), per_row):
        rows.append(order[i : i + per_row])
    y = 80
    for r, row in enumerate(rows):  # back row first (smallest)
        size = int(70 + r * (110 / max(1, len(rows) - 1))) if len(rows) > 1 else 140
        gap = (w - len(row) * size) // (len(row) + 1)
        x = gap
        for face in row:
            f = face.resize((size, size), Image.Resampling.BICUBIC)
            if r == 0:
                f = f.filter(ImageFilter.GaussianBlur(0.8))
            jitter = rng.randint(-gap // 4, gap // 4) if gap > 8 else 0
            canvas.paste(f, (max(0, x + jitter), y + rng.randint(-10, 10)))
            x += size + gap
        y += size + 120
    return canvas


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--students", type=int, default=40)
    ap.add_argument("--strangers", type=int, default=20, help="faces that are never enrolled")
    ap.add_argument("--rounds", type=int, default=8)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--url", default=URL)
    args = ap.parse_args()
    rng = random.Random(args.seed)

    print(f"Reading the zip index of {args.url} ...")
    remote = RemoteFile(args.url)
    zf = zipfile.ZipFile(remote)  # type: ignore[arg-type]
    subjects: dict[str, list[str]] = {}
    for name in zf.namelist():
        parts = name.strip("/").split("/")
        if name.endswith(".png") and len(parts) >= 2:
            subjects.setdefault(parts[-2], []).append(name)
    ids = sorted(s for s, files in subjects.items() if len(files) >= 20)
    need = args.students + args.strangers
    if len(ids) < need:
        raise SystemExit(f"only {len(ids)} subjects in the archive, need {need}")
    picked = rng.sample(ids, need)
    students, strangers = picked[: args.students], picked[args.students :]

    blobs: dict[str, bytes] = {}

    def prefetch(names: set[str]) -> None:
        todo = sorted(names - blobs.keys())
        with ThreadPoolExecutor(max_workers=16) as pool:
            for name, data in zip(
                todo, pool.map(lambda n: fetch_member(args.url, zf.getinfo(n)), todo), strict=True
            ):
                blobs[name] = data
        print(f"fetched {len(todo)} images", flush=True)

    def load(name: str) -> Image.Image:
        return Image.open(io.BytesIO(blobs[name])).convert("RGB")

    def by_index(subject: str) -> list[str]:
        return sorted(subjects[subject], key=lambda n: int(Path(n).stem))

    images = ROOT / "images"
    if images.exists():
        shutil.rmtree(images)
    (images / "gallery").mkdir(parents=True)
    (images / "photos").mkdir(parents=True)

    codes = {s: f"SYN{i + 1:03d}" for i, s in enumerate(students)}
    # First renders are the plain set: enrollment selfies. Other renders (pose, accessories)
    # are what shows up in class.
    selfies = {s: by_index(s)[:GALLERY_IMAGES] for s in students}
    spare = {s: by_index(s)[GALLERY_IMAGES:] for s in students}
    spare.update({s: by_index(s) for s in strangers})

    # Plan every photo first, then download all needed images in parallel.
    plan: list[tuple[str, str, list[str], list[str]]] = []  # round, photo, people, image names
    for r in range(1, args.rounds + 1):
        present = rng.sample(students, int(len(students) * rng.uniform(0.75, 0.95)))
        visitors = rng.sample(strangers, rng.randint(2, 5))
        everyone = present + visitors
        rng.shuffle(everyone)
        half = len(everyone) // 2
        overlap = max(2, len(everyone) // 5)  # people visible from both camera positions
        groups = [everyone[: half + overlap // 2], everyone[half - overlap // 2 :]]
        for p, group in enumerate(groups, start=1):
            names = [rng.choice(spare[s]) for s in group]
            plan.append((f"r{r:02d}", f"photos/r{r:02d}-p{p}.jpg", group, names))
        print(f"round {r}: {len(present)} students, {len(visitors)} strangers, 2 photos")

    prefetch({n for s in students for n in selfies[s]} | {n for *_, ns in plan for n in ns})

    for s in students:
        folder = images / "gallery" / codes[s]
        folder.mkdir()
        for k, name in enumerate(selfies[s]):
            selfie(load(name), rng).save(folder / f"{k}.jpg", quality=92)
    manifest: dict[str, list[str]] = {}
    rounds: dict[str, list[str]] = {}
    for rnd, rel, group, names in plan:
        class_photo([load(n) for n in names], rng).save(images / rel, quality=88)
        manifest[rel] = sorted(codes[s] for s in group if s in codes)
        rounds.setdefault(rnd, []).append(rel)

    (ROOT / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")
    (ROOT / "rounds.json").write_text(json.dumps(rounds, indent=1) + "\n")
    (images / "SOURCE.txt").write_text(
        "Synthetic faces from DigiFace-1M (Microsoft), Research Use of Data Agreement v1.0:\n"
        "non-commercial research only. https://github.com/microsoft/DigiFace1M\n"
    )
    print(
        f"done: {len(students)} students, {len(manifest)} photos, "
        f"zip index {remote.fetched / 1e6:.1f} MB + {sum(map(len, blobs.values())) / 1e6:.1f} MB"
    )


if __name__ == "__main__":
    main()
