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


def match_faces(
    faces: Sequence[NDArray[np.float32]],
    qualities: Sequence[float],
    gallery: Mapping[int, NDArray[np.float32]],
    thresholds: MatchThresholds,
) -> list[FaceMatch]:
    """Assign faces to students, at most one face per student.

    gallery maps student_id -> array (k, D) of L2-normalised embeddings.
    Uses the Hungarian algorithm on cosine similarity so two faces can never
    both be assigned to the same student.
    """
    n = len(faces)
    results: list[FaceMatch | None] = [None] * n
    usable = [i for i in range(n) if qualities[i] >= thresholds.min_quality]
    for i in range(n):
        if qualities[i] < thresholds.min_quality:
            results[i] = FaceMatch(i, None, 0.0, Decision.LOW_QUALITY)

    student_ids = list(gallery.keys())
    if usable and student_ids:
        scores = np.array(
            [[score_against(faces[i], gallery[s]) for s in student_ids] for i in usable],
            dtype=np.float64,
        )
        rows, cols = linear_sum_assignment(-scores)
        for r, c in zip(rows, cols, strict=True):
            score = float(scores[r, c])
            face_index = usable[r]
            if score >= thresholds.high:
                results[face_index] = FaceMatch(face_index, student_ids[c], score, Decision.MATCHED)
            elif score >= thresholds.low:
                results[face_index] = FaceMatch(face_index, student_ids[c], score, Decision.REVIEW)

    for i in usable:
        if results[i] is None:
            results[i] = FaceMatch(i, None, 0.0, Decision.UNKNOWN)
    return [r for r in results if r is not None]
