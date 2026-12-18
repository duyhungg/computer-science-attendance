"""Face detection, embedding and matching.

Code outside this package must only use the `FaceEngine` interface and the
matching helpers; never import InsightFace / ONNX directly.
"""

from face_ai.engine import DetectedFace, FaceEngine, get_engine, model_version_for
from face_ai.matching import Decision, FaceMatch, MatchThresholds, match_faces, score_against

__all__ = [
    "Decision",
    "DetectedFace",
    "FaceEngine",
    "FaceMatch",
    "MatchThresholds",
    "get_engine",
    "model_version_for",
    "match_faces",
    "score_against",
]
