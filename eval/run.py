"""Evaluate the face pipeline on real, labelled class photos.

Layout (keep it OUTSIDE git, see .gitignore):
    eval/images/
      gallery/<student_code>/*.jpg     3-5 enrollment selfies per student
      photos/*.jpg                     class photos
    eval/manifest.json                 {"photos/xxx.jpg": ["SV001", "SV002", ...]}
    eval/rounds.json (optional)        {"r01": ["photos/a.jpg", "photos/b.jpg"]} (one round)

No consented real photos yet? `python eval/synthetic.py` builds a synthetic set (DigiFace-1M).

Run:  python eval/run.py --engine insightface --high 0.55 --low 0.35
Prints recall, wrong-identity rate (most important), review rate and time per photo.
Paste the output into the PR description when changing services/ai.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
from face_ai import Decision, MatchThresholds, get_engine, match_faces
from face_ai.engine import load_image

ROOT = Path(__file__).resolve().parent


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", default="insightface")
    ap.add_argument("--high", type=float, default=0.55)
    ap.add_argument("--low", type=float, default=0.35)
    ap.add_argument("--min-quality", type=float, default=0.5)
    ap.add_argument("--gap-score", type=float, default=0.45)
    ap.add_argument("--gap", type=float, default=0.12, help="gap rule (ADR 0007), 0 = off")
    args = ap.parse_args()

    engine = get_engine(args.engine)
    th = MatchThresholds(
        high=args.high,
        low=args.low,
        min_quality=args.min_quality,
        gap_score=args.gap_score,
        min_gap=args.gap,
    )
    images = ROOT / "images"
    manifest: dict[str, list[str]] = json.loads((ROOT / "manifest.json").read_text())

    codes = sorted(p.name for p in (images / "gallery").iterdir() if p.is_dir())
    gallery: dict[int, np.ndarray] = {}
    for idx, code in enumerate(codes):
        embs = []
        for f in sorted((images / "gallery" / code).glob("*")):
            selfie = load_image(f.read_bytes(), max_side=1280)
            faces = engine.analyze(selfie, single_face=True)
            if len(faces) == 1:
                embs.append(faces[0].embedding)
        if embs:
            gallery[idx] = np.stack(embs)
        else:
            print(f"WARN no usable selfie for {code}")

    detected: dict[str, list] = {}  # photo -> faces, so rounds reuse the same detections
    tp = wrong = missed = review = total_expected = 0
    elapsed = 0.0
    for rel, expected in manifest.items():
        t0 = time.perf_counter()
        faces = engine.analyze(load_image((images / rel).read_bytes()))
        res = match_faces([f.embedding for f in faces], [f.quality for f in faces], gallery, th)
        elapsed += time.perf_counter() - t0
        detected[rel] = faces
        exp = set(expected)
        found = {
            codes[m.student_id]
            for m in res
            if m.decision is Decision.MATCHED and m.student_id is not None
        }
        review += sum(m.decision is Decision.REVIEW for m in res)
        tp += len(found & exp)
        wrong += len(found - exp)
        missed += len(exp - found)
        total_expected += len(exp)
        print(f"{rel}: faces={len(faces)} matched={len(found)} wrong={sorted(found - exp)}")

    n = max(1, len(manifest))
    print("\n=== Summary (per photo) ===")
    print(f"engine          {engine.model_version}  high={args.high} low={args.low} gap={args.gap_score}+{args.gap}")
    print(f"recall          {tp / max(1, total_expected):.3f}  ({tp}/{total_expected})")
    print(f"wrong identity  {wrong / max(1, tp + wrong):.3f}  ({wrong})")
    print(f"missed          {missed}")
    print(f"needs review    {review}")
    print(f"time per photo  {elapsed / n:.2f}s")

    rounds_file = ROOT / "rounds.json"
    if rounds_file.exists():
        rounds: dict[str, list[str]] = json.loads(rounds_file.read_text())
        print("\n=== Rounds: several photos per round (ADR 0003) ===")
        for label, per_photo in (
            ("one assignment for all photos (old)", False),
            ("per photo, then merge (new)", True),
        ):
            r_tp = r_wrong = r_missed = r_review = r_total = 0
            for photos in rounds.values():
                faces = [f for p in photos for f in detected[p]]
                groups = [p for p in photos for _ in detected[p]] if per_photo else None
                res = match_faces(
                    [f.embedding for f in faces],
                    [f.quality for f in faces],
                    gallery,
                    th,
                    groups=groups,
                )
                exp = {c for p in photos for c in manifest[p]}
                found = {
                    codes[m.student_id]
                    for m in res
                    if m.decision is Decision.MATCHED and m.student_id is not None
                }
                flagged = {
                    codes[m.student_id]
                    for m in res
                    if m.decision is Decision.REVIEW and m.student_id is not None
                }
                r_tp += len(found & exp)
                r_wrong += len(found - exp)
                r_missed += len(exp - found)
                r_review += len(flagged - exp)  # absent students the lecturer is asked about
                r_total += len(exp)
            print(f"{label}")
            print(f"  recall          {r_tp / max(1, r_total):.3f}  ({r_tp}/{r_total})")
            print(f"  wrong identity  {r_wrong / max(1, r_tp + r_wrong):.3f}  ({r_wrong})")
            print(f"  absent flagged  {r_review}  (absent students proposed for review)")


if __name__ == "__main__":
    main()
