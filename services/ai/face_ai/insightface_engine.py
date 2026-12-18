"""InsightFace implementation (SCRFD detector + ArcFace embedding).

Note: the pretrained `buffalo_l` weights are licensed for non-commercial use only.
Swap the model (or buy a licence) before any commercial deployment.
"""

from __future__ import annotations

import os

import numpy as np
from PIL import Image

from face_ai.engine import DetectedFace, l2_normalize, pad_to_shrink
from face_ai.quality import face_quality

MODEL_NAME = os.environ.get("INSIGHTFACE_MODEL", "buffalo_l")
DET_SIZE = int(os.environ.get("INSIGHTFACE_DET_SIZE", "1280"))


def model_version() -> str:
    # Embeddings only depend on the recognition model, not on the detector size.
    return f"insightface-{MODEL_NAME}"


class InsightFaceEngine:
    def __init__(self) -> None:
        from insightface.app import FaceAnalysis

        providers = os.environ.get("ONNX_PROVIDERS", "CPUExecutionProvider").split(",")
        self._app = FaceAnalysis(
            name=MODEL_NAME,
            allowed_modules=["detection", "recognition"],
            providers=providers,
        )
        # A large det_size keeps small faces at the back of the classroom.
        self._app.prepare(ctx_id=0, det_size=(DET_SIZE, DET_SIZE))
        self.model_version = model_version()

    def analyze(self, image: Image.Image) -> list[DetectedFace]:
        faces = self._detect(image, (0, 0))
        if not faces:
            # The detector input is DET_SIZE wide, so a face filling ~40%+ of the frame (a close
            # selfie) is too big to be found. Retry with the photo shrunk inside a padded canvas.
            padded, offset = pad_to_shrink(image)
            faces = self._detect(padded, offset)
        return faces

    def _detect(self, image: Image.Image, offset: tuple[int, int]) -> list[DetectedFace]:
        bgr = np.asarray(image.convert("RGB"))[:, :, ::-1].copy()
        ox, oy = offset
        results: list[DetectedFace] = []
        for f in self._app.get(bgr):
            x1, y1, x2, y2 = (float(v) for v in f.bbox)
            results.append(
                DetectedFace(
                    bbox=(x1 - ox, y1 - oy, x2 - ox, y2 - oy),
                    det_score=float(f.det_score),
                    quality=face_quality(
                        width=x2 - x1,
                        height=y2 - y1,
                        det_score=float(f.det_score),
                        landmarks=np.asarray(f.kps) if f.kps is not None else None,
                    ),
                    embedding=l2_normalize(np.asarray(f.normed_embedding, dtype=np.float32)),
                )
            )
        return results
