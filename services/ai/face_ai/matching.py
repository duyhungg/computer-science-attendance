from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from enum import StrEnum

import numpy as np
from numpy.typing import NDArray
from scipy.optimize import linear_sum_assignment


class Decision(StrEnum):
    MATCHED = "matched"  # confident: counted as seen (see MatchThresholds)
    REVIEW = "review"  # score >= low but not confident: lecturer must confirm
    UNKNOWN = "unknown"  # no enrolled student is close enough
    LOW_QUALITY = "low_quality"  # face too small/blurred to judge
    # The same student, confidently matched again in another photo of the round.
    # Only the best face per student counts; this one is kept for display.
    DUPLICATE = "duplicate"


# The gap rule compares a face with the *other* enrolled students. With only a few of them the
# runner-up is far away by chance, so the gap says nothing: below this many, only `high` counts.
MIN_STUDENTS_FOR_GAP = 10


@dataclass(frozen=True)
class MatchThresholds:
    """A face is confidently a student when its score is >= high, or (gap rule, ADR 0007) when
    it is >= gap_score and leads the second most similar student by at least min_gap.
    min_gap = 0 turns the gap rule off."""

    high: float = 0.55
    low: float = 0.35
    min_quality: float = 0.5
    gap_score: float = 0.45
    min_gap: float = 0.0

    def __post_init__(self) -> None:
        if not (0 <= self.low <= self.high <= 1):
            raise ValueError("Thresholds must satisfy 0 <= low <= high <= 1")
        if not (0 <= self.min_gap <= 1 and 0 <= self.gap_score <= 1):
            raise ValueError("gap_score and min_gap must be between 0 and 1")

    def confident(self, score: float, gap: float) -> bool:
        by_gap = 0 < self.min_gap <= gap and score >= max(self.low, self.gap_score)
        return score >= self.high or by_gap


@dataclass(frozen=True)
class FaceMatch:
    face_index: int
    student_id: int | None
    score: float
    decision: Decision


def score_against(face: NDArray[np.float32], gallery: NDArray[np.float32]) -> float:
    """Best cosine similarity between one face and a student's embeddings."""
    if gallery.size == 0:
        return -1.0
    return float(np.max(gallery @ face))


def _assign(
    face_indices: Sequence[int],
    faces: Sequence[NDArray[np.float32]],
    gallery: Mapping[int, NDArray[np.float32]],
    student_ids: Sequence[int],
) -> list[tuple[int, int, float, float]]:
    """Hungarian assignment inside one photo: (face_index, student_id, score, gap).

    gap: how far the score leads the face's best score among all other students (negative
    when another student is closer), or 0 when there are too few students to compare with.
    """
    if not face_indices or not student_ids:
        return []
    scores = np.array(
        [[score_against(faces[i], gallery[s]) for s in student_ids] for i in face_indices],
        dtype=np.float64,
    )
    rows, cols = linear_sum_assignment(-scores)
    comparable = len(student_ids) >= MIN_STUDENTS_FOR_GAP
    out = []
    for r, c in zip(rows, cols, strict=True):
        score = float(scores[r, c])
        gap = score - float(np.delete(scores[r], c).max()) if comparable else 0.0
        out.append((face_indices[r], student_ids[c], score, gap))
    return out


def match_faces(
    faces: Sequence[NDArray[np.float32]],
    qualities: Sequence[float],
    gallery: Mapping[int, NDArray[np.float32]],
    thresholds: MatchThresholds,
    groups: Sequence[object] | None = None,
) -> list[FaceMatch]:
    """Assign faces to students, at most one counted face per student.

    gallery maps student_id -> array (k, D) of L2-normalised embeddings.
    groups[i] names the photo face i comes from (None: all faces are one photo).

    Inside one photo, the Hungarian algorithm on cosine similarity makes sure two
    faces are never given to the same student. Across photos of the same round the
    same student legitimately appears several times; running one assignment over all
    photos would push their extra faces onto *other* (absent) students and create
    wrong identities. So each photo is assigned on its own, then for every student
    only the best face counts (a confident one before a merely similar one). The other
    faces become DUPLICATE when they are confident matches too and UNKNOWN otherwise:
    we prefer to miss a person over naming the wrong one.
    """
    n = len(faces)
    groups = list(groups) if groups is not None else [0] * n
    if len(groups) != n:
        raise ValueError("groups must have one entry per face")
    results: list[FaceMatch | None] = [None] * n
    for i in range(n):
        if qualities[i] < thresholds.min_quality:
            results[i] = FaceMatch(i, None, 0.0, Decision.LOW_QUALITY)

    student_ids = list(gallery.keys())
    by_group: dict[object, list[int]] = {}
    for i in range(n):
        if results[i] is None:
            by_group.setdefault(groups[i], []).append(i)

    candidates: list[tuple[int, int, float, bool]] = []
    for face_indices in by_group.values():
        for i, s, score, gap in _assign(face_indices, faces, gallery, student_ids):
            candidates.append((i, s, score, thresholds.confident(score, gap)))

    # Best face per student across photos wins; ties go to the earlier face.
    candidates.sort(key=lambda c: (not c[3], -c[2], c[0]))
    taken: set[int] = set()
    for face_index, student_id, score, confident in candidates:
        if score < thresholds.low:
            continue
        if student_id in taken:
            if confident:
                results[face_index] = FaceMatch(face_index, student_id, score, Decision.DUPLICATE)
            continue
        taken.add(student_id)
        decision = Decision.MATCHED if confident else Decision.REVIEW
        results[face_index] = FaceMatch(face_index, student_id, score, decision)

    return [
        r if r is not None else FaceMatch(i, None, 0.0, Decision.UNKNOWN)
        for i, r in enumerate(results)
    ]
