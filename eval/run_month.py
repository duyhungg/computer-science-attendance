"""Evaluate the whole pipeline on a month of one class (built by eval/class_month.py).

    python eval/run_month.py --data ../attendance-testdata/class60-month [--sweep 0.45,0.5:0.3,0.6]

The real code runs end to end: FaceEngine (detect + embed) -> match_faces per round (several
photos, ADR 0003) -> compute_session_attendance (the single source of truth, CLAUDE.md §4).
It reports, against ground_truth.json:
  - per round: recall, wrong identities (the number that must stay at 0), faces left for review
  - strangers: with part of the class not enrolled, how often they are taken for a classmate
  - per session: final statuses, (a) AI alone, (b) AI + lecturer confirming the review list
  - per student over the month: absences found vs real, the 20 % absence rule
Writes <data>/results/report.md, results.json and per_student.csv.
"""

from __future__ import annotations

import argparse
import csv
import json
import pickle
import random
import sys
import time
from collections import Counter
from datetime import datetime
from pathlib import Path

import numpy as np
from face_ai import Decision, MatchThresholds, get_engine, match_faces
from face_ai.engine import load_image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "services" / "api"))
from app.domain.attendance import (
    RoundInfo,
    Sighting,
    compute_session_attendance,
)

STATUSES = ["present", "late", "left_early", "absent"]
ABSENCE_LIMIT = 0.2  # share of sessions a student may miss (typical university rule)


def analyse(data: Path, truth: dict, engine_name: str):  # type: ignore[no-untyped-def]
    """Embeddings of every selfie and every face of every class photo (done once)."""
    engine = get_engine(engine_name)
    codes = [s["code"] for s in truth["students"]]
    gallery: dict[int, np.ndarray] = {}
    for idx, code in enumerate(codes):
        folder = data / "gallery" / code
        if not folder.is_dir():
            continue  # no face profile
        embs = []
        for f in sorted(folder.glob("*.jpg")):
            selfie = load_image(f.read_bytes(), max_side=1280)
            faces = engine.analyze(selfie, single_face=True)
            if len(faces) == 1:
                embs.append(faces[0].embedding)
        if embs:
            gallery[idx] = np.stack(embs)
        else:
            print(f"WARN: no usable selfie for {code}")
    photos: dict[str, list] = {}
    seconds = 0.0
    for sess in truth["sessions"]:
        for rnd in sess["rounds"]:
            for p in rnd["photos"]:
                t0 = time.perf_counter()
                photos[p["file"]] = engine.analyze(
                    load_image((data / p["file"]).read_bytes())
                )
                seconds += time.perf_counter() - t0
        print(f"analysed {sess['date']}", flush=True)
    return engine.model_version, codes, gallery, photos, seconds / max(1, len(photos))


def evaluate(
    truth: dict, codes: list[str], gallery: dict, photos: dict, th: MatchThresholds
) -> dict:
    idx = {c: i for i, c in enumerate(codes)}
    enrolled = {codes[i] for i in gallery}
    cls = truth["class"]
    face = Counter()  # round level
    ai_only: Counter = Counter()  # (truth, predicted) for students with a face profile
    with_review: Counter = Counter()
    absences = {c: {"real": 0, "ai": 0, "ai_review": 0} for c in codes}
    no_face_matched = 0
    sessions_out = []
    for sess in truth["sessions"]:
        rounds = []
        seen_ai: list[Sighting] = []
        seen_rev: list[Sighting] = []
        for rnd in sess["rounds"]:
            rid = rnd["round_no"]
            rounds.append(RoundInfo(rid, rid, datetime.fromisoformat(rnd["taken_at"])))
            faces, groups = [], []
            for p in rnd["photos"]:
                faces += photos[p["file"]]
                groups += [p["file"]] * len(photos[p["file"]])
            res = match_faces(
                [f.embedding for f in faces],
                [f.quality for f in faces],
                gallery,
                th,
                groups=groups,
            )
            really = {c for p in rnd["photos"] for c in p["students"]}
            expected = really & enrolled
            matched = {
                codes[m.student_id]
                for m in res
                if m.decision is Decision.MATCHED and m.student_id is not None
            }
            review = {
                codes[m.student_id]
                for m in res
                if m.decision is Decision.REVIEW and m.student_id is not None
            }
            face["expected"] += len(expected)
            face["found"] += len(matched & expected)
            face["wrong"] += len(matched - really)
            face["review_right"] += len((review - matched) & expected)
            face["review_wrong"] += len(review - really)
            face["faces"] += len(faces)
            face["unknown"] += sum(m.decision is Decision.UNKNOWN for m in res)
            face["low_quality"] += sum(m.decision is Decision.LOW_QUALITY for m in res)
            face["strangers"] += sum(p["strangers"] for p in rnd["photos"])
            no_face_matched += len(matched & (really - enrolled))
            seen_ai += [Sighting(rid, idx[c]) for c in matched]
            # The lecturer confirms the right review proposals and rejects the wrong ones.
            seen_rev += [Sighting(rid, idx[c]) for c in matched | (review & really)]
        start = datetime.fromisoformat(sess["started_at"])
        ids = [idx[c] for c in codes]
        args = (start, cls["late_after_minutes"])
        kw = {"detect_left_early": cls["detect_left_early"]}
        got_ai = compute_session_attendance(ids, rounds, seen_ai, *args, **kw)
        got_rev = compute_session_attendance(ids, rounds, seen_rev, *args, **kw)
        wrong_rows = []
        for c in codes:
            real = sess["status"][c]
            a, r = got_ai[idx[c]].status.value, got_rev[idx[c]].status.value
            absences[c]["real"] += real == "absent"
            absences[c]["ai"] += a == "absent"
            absences[c]["ai_review"] += r == "absent"
            if c in enrolled:
                ai_only[(real, a)] += 1
                with_review[(real, r)] += 1
                if r != real:
                    wrong_rows.append(
                        {"code": c, "real": real, "ai_review": r, "ai": a}
                    )
        sessions_out.append({"date": sess["date"], "to_fix_after_review": wrong_rows})

    n_sessions = len(truth["sessions"])

    def summary(conf: Counter) -> dict:
        total = sum(conf.values())
        right = sum(v for (t, p), v in conf.items() if t == p)
        return {
            "accuracy": right / max(1, total),
            "absent_shown_attending": sum(
                v for (t, p), v in conf.items() if t == "absent" and p != "absent"
            ),
            "attending_shown_absent": sum(
                v for (t, p), v in conf.items() if t != "absent" and p == "absent"
            ),
            "to_fix_per_session": (total - right) / max(1, n_sessions),
            "confusion": {f"{t}->{p}": v for (t, p), v in sorted(conf.items())},
        }

    over = lambda n: n / max(1, n_sessions) > ABSENCE_LIMIT
    return {
        "thresholds": {
            "high": th.high,
            "low": th.low,
            "min_quality": th.min_quality,
            "gap_score": th.gap_score,
            "min_gap": th.min_gap,
        },
        "rounds": {
            **face,
            "recall": face["found"] / max(1, face["expected"]),
            "wrong_identity_rate": face["wrong"]
            / max(1, face["found"] + face["wrong"]),
            "no_face_profile_matched": no_face_matched,
        },
        "attendance_ai_only": summary(ai_only),
        "attendance_ai_plus_review": summary(with_review),
        "absences": absences,
        "absence_rule": {
            "real_over_limit": sorted(
                c for c, a in absences.items() if over(a["real"])
            ),
            "ai_review_over_limit": sorted(
                c for c, a in absences.items() if over(a["ai_review"])
            ),
        },
        "sessions": sessions_out,
    }


def partly_enrolled(
    truth: dict, codes: list[str], gallery: dict, photos: dict, th: MatchThresholds
) -> list[dict]:
    """Random classes where only some students enrolled: the others are strangers in the room.
    With everybody enrolled a wrong name is hard to provoke, so this is the stricter test."""
    idx = {c: i for i, c in enumerate(codes)}
    rng = random.Random(7)
    out = []
    for size in (5, 10, 20, 40):
        if size >= len(gallery):
            continue
        found = expected = wrong = 0
        for _ in range(20):
            sub = {k: gallery[k] for k in rng.sample(sorted(gallery), size)}
            for rnd in (r for s in truth["sessions"] for r in s["rounds"]):
                faces = [f for p in rnd["photos"] for f in photos[p["file"]]]
                groups = [p["file"] for p in rnd["photos"] for _ in photos[p["file"]]]
                really = {idx[c] for p in rnd["photos"] for c in p["students"]}
                res = match_faces(
                    [f.embedding for f in faces],
                    [f.quality for f in faces],
                    sub,
                    th,
                    groups=groups,
                )
                got = {m.student_id for m in res if m.decision is Decision.MATCHED}
                found += len(got & really)
                wrong += len(got - really)
                expected += len(really & set(sub))
        out.append(
            {"enrolled": size, "found": found, "expected": expected, "wrong": wrong}
        )
    return out


def verdict(r: dict) -> list[str]:
    rd, rev = r["rounds"], r["attendance_ai_plus_review"]
    lines = []
    ok_wrong = rd["wrong"] == 0 and rd["no_face_profile_matched"] == 0
    lines.append(
        f"- {'ĐẠT' if ok_wrong else 'CHƯA ĐẠT'}: nhận nhầm người = {rd['wrong']} "
        f"(tỉ lệ {rd['wrong_identity_rate']:.2%}); sinh viên chưa đăng ký bị gán tên người khác = "
        f"{rd['no_face_profile_matched']}. Yêu cầu: 0 (CLAUDE.md §5)."
    )
    ok_fraud = rev["absent_shown_attending"] == 0
    lines.append(
        f"- {'ĐẠT' if ok_fraud else 'CHƯA ĐẠT'}: sinh viên vắng mà hệ thống ghi có mặt/trễ = "
        f"{rev['absent_shown_attending']}. Yêu cầu: 0."
    )
    lines.append(
        f"- Độ phủ (recall) mỗi lượt: {rd['recall']:.1%}. Sau khi giảng viên duyệt danh sách "
        f"'cần xác nhận', giảng viên còn phải sửa tay trung bình {rev['to_fix_per_session']:.1f} "
        f"sinh viên/buổi (đa số là người có mặt nhưng bị bỏ sót)."
    )
    return lines


def write_report(
    data: Path, model: str, sec: float, main: dict, sweep: list[dict], truth: dict
) -> None:
    res = data / "results"
    res.mkdir(exist_ok=True)
    (res / "results.json").write_text(
        json.dumps(
            {"model": model, "seconds_per_photo": sec, "main": main, "sweep": sweep},
            indent=1,
            ensure_ascii=False,
        )
    )
    names = {s["code"]: s for s in truth["students"]}
    with (res / "per_student.csv").open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(
            [
                "MSSV",
                "Họ và tên",
                "Thói quen",
                "Có hồ sơ khuôn mặt",
                "Vắng thật",
                "Vắng theo AI",
                "Vắng sau duyệt",
            ]
        )
        for c, a in main["absences"].items():
            s = names[c]
            w.writerow(
                [
                    c,
                    s["name"],
                    s["habit"],
                    "có" if s["has_face"] else "không",
                    a["real"],
                    a["ai"],
                    a["ai_review"],
                ]
            )

    rd, ai, rev = (
        main["rounds"],
        main["attendance_ai_only"],
        main["attendance_ai_plus_review"],
    )
    n_photos = sum(len(r["photos"]) for s in truth["sessions"] for r in s["rounds"])
    md = [
        "# Báo cáo đánh giá AI điểm danh: 1 lớp, 1 tháng",
        "",
        (
            f"- Dữ liệu: {len(truth['students'])} sinh viên ({sum(not s['has_face'] for s in truth['students'])} chưa đăng ký khuôn mặt), "
            f"{len(truth['sessions'])} buổi, {n_photos} ảnh lớp; khuôn mặt tổng hợp DigiFace-1M."
        ),
        (
            f"- Model: `{model}`; ngưỡng high={main['thresholds']['high']} low={main['thresholds']['low']}, "
            f"luật khoảng cách từ {main['thresholds']['gap_score']} hơn {main['thresholds']['min_gap']} (0 = tắt); "
            f"{sec:.2f} giây/ảnh trên máy chạy đánh giá."
        ),
        "",
        "## Kết luận",
        "",
        *verdict(main),
        "",
        "## Theo từng lượt (nhận diện)",
        "",
        "| Chỉ số | Giá trị |",
        "|---|---|",
        f"| Recall (tìm đúng / có mặt và đã đăng ký) | {rd['recall']:.1%} ({rd['found']}/{rd['expected']}) |",
        f"| Nhận nhầm người | {rd['wrong']} ({rd['wrong_identity_rate']:.2%}) |",
        f"| Đưa vào 'cần xác nhận' và đúng người | {rd['review_right']} |",
        f"| Đưa vào 'cần xác nhận' nhưng sai (giảng viên sẽ từ chối) | {rd['review_wrong']} |",
        f"| Khuôn mặt phát hiện / mặt lạ / ảnh kém | {rd['faces']} / {rd['unknown']} / {rd['low_quality']} |",
        f"| Người ngoài lớp xuất hiện trong ảnh | {rd['strangers']} |",
        "",
        "## Kết quả cuối buổi (sinh viên có hồ sơ khuôn mặt)",
        "",
        "| | Chỉ AI | AI + giảng viên duyệt 'cần xác nhận' |",
        "|---|---|---|",
        f"| Đúng trạng thái | {ai['accuracy']:.1%} | {rev['accuracy']:.1%} |",
        f"| Vắng nhưng ghi có mặt/trễ | {ai['absent_shown_attending']} | {rev['absent_shown_attending']} |",
        f"| Có mặt/trễ nhưng ghi vắng | {ai['attending_shown_absent']} | {rev['attending_shown_absent']} |",
        f"| Số sinh viên phải sửa tay mỗi buổi | {ai['to_fix_per_session']:.1f} | {rev['to_fix_per_session']:.1f} |",
        "",
        "Ma trận nhầm lẫn (thật -> hệ thống, sau khi duyệt): "
        + ", ".join(
            f"{k}: {v}"
            for k, v in rev["confusion"].items()
            if k.split("->")[0] != k.split("->")[1]
        ),
        "",
        "## Quy tắc vắng quá 20% số buổi",
        "",
        f"- Thực tế: {', '.join(main['absence_rule']['real_over_limit']) or 'không ai'}",
        f"- Theo hệ thống (sau duyệt): {', '.join(main['absence_rule']['ai_review_over_limit']) or 'không ai'}",
        "",
        (
            "Chi tiết từng sinh viên: `per_student.csv`. Sinh viên chưa đăng ký khuôn mặt luôn bị ghi vắng "
            "cho đến khi giảng viên điểm danh tay; đó là hành vi đúng (CLAUDE.md §6)."
        ),
    ]
    md += [
        "",
        "## Khi chỉ một phần lớp đăng ký khuôn mặt",
        "",
        "20 lớp ngẫu nhiên cho mỗi cỡ; người chưa đăng ký đóng vai người lạ trong ảnh.",
        "",
        "| Số người đã đăng ký | recall | nhận nhầm |",
        "|---|---|---|",
        *(
            f"| {p['enrolled']} | {p['found'] / max(1, p['expected']):.1%} | "
            f"{p['wrong']}/{p['found'] + p['wrong']} |"
            for p in main["partly_enrolled"]
        ),
    ]
    if sweep:
        md += [
            "",
            "## Thử các ngưỡng",
            "",
            "| high | low | gap | recall | nhận nhầm | cần xác nhận (đúng/sai) | vắng mà ghi có mặt | sửa tay/buổi |",
            "|---|---|---|---|---|---|---|---|",
        ]
        for s in sweep:
            r, v = s["rounds"], s["attendance_ai_plus_review"]
            md.append(
                f"| {s['thresholds']['high']:.2f} | {s['thresholds']['low']:.2f} | {s['thresholds']['min_gap']:.2f} | {r['recall']:.1%} | {r['wrong']} | "
                f"{r['review_right']}/{r['review_wrong']} | {v['absent_shown_attending']} | {v['to_fix_per_session']:.1f} |"
            )
    md += [
        "",
        "## Giới hạn",
        "",
        (
            "Khuôn mặt tổng hợp được dán lên nền đơn giản: dễ hơn ảnh lớp thật (ánh sáng, che khuất, góc chụp). "
            "Dùng số liệu này để so sánh các phiên bản; chọn ngưỡng production trên ảnh thật có sự đồng ý."
        ),
    ]
    (res / "report.md").write_text("\n".join(md) + "\n")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, required=True)
    ap.add_argument("--engine", default="insightface")
    ap.add_argument("--high", type=float, default=0.55)
    ap.add_argument("--low", type=float, default=0.35)
    ap.add_argument("--min-quality", type=float, default=0.5)
    ap.add_argument("--gap-score", type=float, default=0.45)
    ap.add_argument("--gap", type=float, default=0.12, help="gap rule, 0 = off")
    ap.add_argument(
        "--sweep",
        default="",
        help="other thresholds to try: high, high:low or high:low:gap, e.g. 0.45,0.5:0.3,0.55:0.4:0",
    )
    ap.add_argument(
        "--fresh",
        action="store_true",
        help="ignore the cached face analysis of earlier runs",
    )
    args = ap.parse_args()
    truth = json.loads((args.data / "ground_truth.json").read_text())
    # Detection is the slow part (about 1 s per photo on a CPU): keep it next to the data, so
    # trying other thresholds takes seconds. It holds embeddings: never copy it into the repo.
    cache = args.data / "results" / f"analysis-{args.engine}.pkl"
    if cache.exists() and not args.fresh:
        model, codes, gallery, photos, sec = pickle.loads(cache.read_bytes())
        print(f"using the cached face analysis {cache} (--fresh to redo it)")
    else:
        model, codes, gallery, photos, sec = analyse(args.data, truth, args.engine)
        cache.parent.mkdir(exist_ok=True)
        cache.write_bytes(pickle.dumps((model, codes, gallery, photos, sec)))
    th = MatchThresholds(
        args.high, args.low, args.min_quality, args.gap_score, args.gap
    )
    main_res = evaluate(truth, codes, gallery, photos, th)
    main_res["partly_enrolled"] = partly_enrolled(truth, codes, gallery, photos, th)
    sweep = []
    for item in [x.strip() for x in args.sweep.split(",") if x.strip()]:
        parts = [float(x) for x in item.split(":")]
        h = parts[0]
        low = parts[1] if len(parts) > 1 else min(args.low, h - 0.05)
        gap = parts[2] if len(parts) > 2 else args.gap
        sweep.append(
            evaluate(
                truth,
                codes,
                gallery,
                photos,
                MatchThresholds(h, low, args.min_quality, args.gap_score, gap),
            )
        )
    write_report(args.data, model, sec, main_res, sweep, truth)
    print((args.data / "results" / "report.md").read_text())


if __name__ == "__main__":
    main()
