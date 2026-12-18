from __future__ import annotations

import numpy as np
from numpy.typing import NDArray

MIN_FACE_PX = 40.0


def face_quality(
    width: float,
    height: float,
    det_score: float,
    landmarks: NDArray[np.float32] | None = None,
) -> float:
    """Cheap quality score in [0, 1] from size, detector confidence and pose.

    Pose is estimated from the 5 landmarks: the nose should sit between the eyes.
    """
    size = min(width, height)
    size_score = float(np.clip((size - MIN_FACE_PX / 2) / MIN_FACE_PX, 0.0, 1.0))
    pose_score = 1.0
    if landmarks is not None and landmarks.shape == (5, 2):
        left_eye, right_eye, nose = landmarks[0], landmarks[1], landmarks[2]
        eye_dist = float(np.linalg.norm(right_eye - left_eye))
        if eye_dist > 0:
            mid = (left_eye + right_eye) / 2
            offset = abs(float(nose[0] - mid[0])) / eye_dist
            pose_score = float(np.clip(1.0 - offset, 0.0, 1.0))
    return round(size_score * 0.4 + det_score * 0.3 + pose_score * 0.3, 4)
