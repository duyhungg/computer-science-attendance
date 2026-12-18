from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from enum import StrEnum

import numpy as np
from numpy.typing import NDArray
from scipy.optimize import linear_sum_assignment


class Decision(StrEnum):
    MATCHED = "matched"  # score >= high: counted as seen
    REVIEW = "review"  # low <= score < high: lecturer must confirm
    UNKNOWN = "unknown"  # no enrolled student is close enough
    LOW_QUALITY = "low_quality"  # face too small/blurred to judge
    # The same student, confidently matched again in another photo of the round.
    # Only the best face per student counts; this one is kept for display.
    DUPLICATE = "duplicate"


@dataclass(frozen=True)
class MatchThresholds:
    high: float = 0.55
    low: float = 0.40
    min_quality: float = 0.5

    def __post_init__(self) -> None:
        if not (0 <= self.low <= self.high <= 1):
            raise ValueError("Thresholds must satisfy 0 <= low <= high <= 1")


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
) -> list[tuple[int, int, float]]:
    """Hungarian assignment inside one photo: (face_index, student_id, score)."""
    if not face_indices or not student_ids:
        return []
    scores = np.array(
        [[score_against(faces[i], gallery[s]) for s in student_ids] for i in face_indices],
        dtype=np.float64,
    )
    rows, cols = linear_sum_assignment(-scores)
    return [
        (face_indices[r], student_ids[c], float(scores[r, c]))
        for r, c in zip(rows, cols, strict=True)
    ]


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
    only the best face counts. The other faces become DUPLICATE when they are still
    a confident match (score >= high) and UNKNOWN otherwise: we prefer to miss a
    person over naming the wrong one.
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

    candidates: list[tuple[int, int, float]] = []
    for face_indices in by_group.values():
        candidates.extend(_assign(face_indices, faces, gallery, student_ids))

    # Best face per student across photos wins; ties go to the earlier face.
    candidates.sort(key=lambda c: (-c[2], c[0]))
    taken: set[int] = set()
    for face_index, student_id, score in candidates:
        if score < thresholds.low:
            continue
        if student_id in taken:
            if score >= thresholds.high:
                results[face_index] = FaceMatch(face_index, student_id, score, Decision.DUPLICATE)
            continue
        taken.add(student_id)
        decision = Decision.MATCHED if score >= thresholds.high else Decision.REVIEW
        results[face_index] = FaceMatch(face_index, student_id, score, decision)

    return [
        r if r is not None else FaceMatch(i, None, 0.0, Decision.UNKNOWN)
        for i, r in enumerate(results)
    ]
