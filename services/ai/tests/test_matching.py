import numpy as np
import pytest

from face_ai.engine import FakeEngine, l2_normalize
from face_ai.matching import Decision, MatchThresholds, match_faces


def vec(seed: int) -> np.ndarray:
    return l2_normalize(np.random.default_rng(seed).standard_normal(512).astype(np.float32))


def noisy(v: np.ndarray, amount: float, seed: int = 0) -> np.ndarray:
    return l2_normalize(
        v
        + amount
        * np.random.default_rng(seed).standard_normal(512).astype(np.float32)
        / np.sqrt(512)
    )


TH = MatchThresholds(high=0.6, low=0.4, min_quality=0.5)


def test_exact_match_is_matched() -> None:
    a, b = vec(1), vec(2)
    res = match_faces([a], [1.0], {10: np.stack([a]), 20: np.stack([b])}, TH)
    assert res[0].student_id == 10
    assert res[0].decision is Decision.MATCHED


def test_one_student_gets_at_most_one_face() -> None:
    a = vec(1)
    res = match_faces([a, noisy(a, 0.3, 5)], [1.0, 1.0], {10: np.stack([a])}, TH)
    assigned = [r for r in res if r.student_id == 10]
    assert len(assigned) == 1
    assert sorted(r.decision for r in res) == sorted([Decision.MATCHED, Decision.UNKNOWN])


def test_stranger_is_unknown() -> None:
    res = match_faces([vec(99)], [1.0], {10: np.stack([vec(1)])}, TH)
    assert res[0].decision is Decision.UNKNOWN
    assert res[0].student_id is None


def test_low_quality_is_not_matched() -> None:
    a = vec(1)
    res = match_faces([a], [0.1], {10: np.stack([a])}, TH)
    assert res[0].decision is Decision.LOW_QUALITY


def test_mid_score_needs_review() -> None:
    a = vec(1)
    # Mix the enrolled vector with an unrelated one to land between thresholds.
    mid = l2_normalize(a + 1.6 * vec(7))
    score = float(mid @ a)
    assert TH.low <= score < TH.high
    res = match_faces([mid], [1.0], {10: np.stack([a])}, TH)
    assert res[0].decision is Decision.REVIEW
    assert res[0].student_id == 10


def test_empty_gallery_marks_all_unknown() -> None:
    res = match_faces([vec(1), vec(2)], [1.0, 1.0], {}, TH)
    assert all(r.decision is Decision.UNKNOWN for r in res)


def test_invalid_thresholds() -> None:
    with pytest.raises(ValueError):
        MatchThresholds(high=0.3, low=0.5)


def test_fake_engine_stripes() -> None:
    from PIL import Image

    img = Image.new("RGB", (30, 10), (255, 255, 255))
    for x in range(0, 10):
        for y in range(10):
            img.putpixel((x, y), (200, 0, 0))
    for x in range(20, 30):
        for y in range(10):
            img.putpixel((x, y), (0, 0, 200))
    faces = FakeEngine().analyze(img)
    assert len(faces) == 2
    again = FakeEngine().analyze(img)
    assert np.allclose(faces[0].embedding, again[0].embedding)
    # The selfie mode may change detector settings, never the identity space.
    selfie = FakeEngine().analyze(img, single_face=True)
    assert np.allclose(faces[0].embedding, selfie[0].embedding)


def test_same_student_in_two_photos_counts_once_and_never_shifts_to_another() -> None:
    a, b = vec(1), vec(2)
    # b is absent. The second photo of `a` must not be pushed onto b.
    faces = [a, noisy(a, 0.4, 3)]
    res = match_faces(
        faces, [1.0, 1.0], {10: np.stack([a]), 20: np.stack([b])}, TH, groups=["p1", "p2"]
    )
    assert res[0].decision is Decision.MATCHED and res[0].student_id == 10
    assert res[1].decision is Decision.DUPLICATE and res[1].student_id == 10
    assert all(r.student_id != 20 for r in res)


def test_weak_second_sighting_in_another_photo_stays_unknown() -> None:
    a = vec(1)
    mid = l2_normalize(a + 1.6 * vec(7))  # between thresholds
    assert TH.low <= float(mid @ a) < TH.high
    res = match_faces([a, mid], [1.0, 1.0], {10: np.stack([a])}, TH, groups=[1, 2])
    assert res[0].decision is Decision.MATCHED
    assert res[1].decision is Decision.UNKNOWN and res[1].student_id is None


def test_different_students_in_different_photos() -> None:
    a, b = vec(1), vec(2)
    res = match_faces([a, b], [1.0, 1.0], {10: np.stack([a]), 20: np.stack([b])}, TH, groups=[1, 2])
    assert [(r.student_id, r.decision) for r in res] == [
        (10, Decision.MATCHED),
        (20, Decision.MATCHED),
    ]


def test_groups_length_must_match() -> None:
    with pytest.raises(ValueError):
        match_faces([vec(1)], [1.0], {}, TH, groups=[1, 2])


def test_pad_to_shrink_centres_image_and_reports_offset() -> None:
    from PIL import Image

    from face_ai.engine import pad_to_shrink

    img = Image.new("RGB", (100, 40), (255, 0, 0))
    canvas, (ox, oy) = pad_to_shrink(img, factor=2.5)
    assert canvas.size == (250, 100)
    assert (ox, oy) == (75, 30)
    assert canvas.getpixel((ox, oy)) == (255, 0, 0)
    assert canvas.getpixel((ox - 1, oy)) == (128, 128, 128)


def test_close_face_retry_reports_boxes_in_the_original_photo() -> None:
    from PIL import Image

    from face_ai.insightface_engine import RETRY_MAX_SIDE, InsightFaceEngine

    seen: list[tuple[int, int]] = []

    class Found:
        # A face over the whole shrunk photo, which sits in the middle of the canvas.
        bbox = np.array([960.0, 720.0, 2240.0, 1680.0])
        det_score = 0.9
        kps = None
        normed_embedding = vec(1)

    eng = InsightFaceEngine.__new__(InsightFaceEngine)  # no model needed
    eng._faces = lambda bgr, size: (
        seen.append(bgr.shape[:2]) or ([] if len(seen) == 1 else [Found()])
    )  # type: ignore[method-assign,func-returns-value]
    faces = eng.analyze(Image.new("RGB", (5120, 3840)))
    assert seen == [(3840, 5120), (2400, 3200)]  # the retry works on RETRY_MAX_SIDE x 2.5
    assert RETRY_MAX_SIDE == 1280
    assert faces[0].bbox == (0, 0, 5120, 3840)


def test_class_photos_are_not_shrunk_but_capped() -> None:
    import io

    from PIL import Image

    from face_ai.engine import CLASS_PHOTO_MAX_SIDE, load_image

    def size(w: int, h: int) -> tuple[int, int]:
        buf = io.BytesIO()
        Image.new("RGB", (w, h)).save(buf, format="JPEG")
        return load_image(buf.getvalue()).size

    assert size(4032, 3024) == (4032, 3024)
    assert max(size(8000, 6000)) == CLASS_PHOTO_MAX_SIDE


# ---- gap rule (ADR 0007)

GAP = MatchThresholds(high=0.8, low=0.4, min_quality=0.5, gap_score=0.45, min_gap=0.12)


def classmates(n: int = 12) -> dict[int, np.ndarray]:
    return {i: np.stack([vec(i)]) for i in range(1, n + 1)}


def middling() -> np.ndarray:
    """A face of student 1 scoring about 0.6: over gap_score, under high."""
    face = l2_normalize(vec(1) + 1.3 * vec(99))
    assert GAP.gap_score < float(face @ vec(1)) < GAP.high
    return face


def test_gap_rule_accepts_a_middling_score_far_ahead_of_everyone_else() -> None:
    (r,) = match_faces([middling()], [1.0], classmates(), GAP)
    assert (r.student_id, r.decision) == (1, Decision.MATCHED)


def test_gap_rule_off_leaves_it_for_review() -> None:
    off = MatchThresholds(high=0.8, low=0.4, min_quality=0.5)
    (r,) = match_faces([middling()], [1.0], classmates(), off)
    assert (r.student_id, r.decision) == (1, Decision.REVIEW)


def test_look_alikes_are_left_to_the_lecturer() -> None:
    # Student 2 is nearly student 1's twin: the face leads by too little to pick one.
    gallery = classmates() | {2: np.stack([noisy(vec(1), 0.3, 4)])}
    (r,) = match_faces([middling()], [1.0], gallery, GAP)
    assert r.decision is Decision.REVIEW


def test_gap_rule_needs_enough_students_to_compare_with() -> None:
    (r,) = match_faces([middling()], [1.0], classmates(9), GAP)
    assert r.decision is Decision.REVIEW
    (r,) = match_faces([middling()], [1.0], classmates(10), GAP)
    assert r.decision is Decision.MATCHED


def test_gap_rule_does_not_apply_below_gap_score() -> None:
    face = l2_normalize(vec(1) + 2.2 * vec(99))
    assert GAP.low <= float(face @ vec(1)) < GAP.gap_score
    (r,) = match_faces([face], [1.0], classmates(), GAP)
    assert r.decision is Decision.REVIEW


def test_confident_by_gap_in_one_photo_counts_once_over_two_photos() -> None:
    res = match_faces([middling(), vec(1)], [1.0, 1.0], classmates(), GAP, groups=["a", "b"])
    assert [(r.student_id, r.decision) for r in res] == [
        (1, Decision.DUPLICATE),
        (1, Decision.MATCHED),
    ]


def test_invalid_gap() -> None:
    with pytest.raises(ValueError):
        MatchThresholds(min_gap=-0.1)
