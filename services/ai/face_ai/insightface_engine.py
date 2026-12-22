"""InsightFace implementation (SCRFD detector + ArcFace embedding).

Note: the pretrained `buffalo_l` weights are licensed for non-commercial use only.
Swap the model (or buy a licence) before any commercial deployment.
"""

from __future__ import annotations

import os
from typing import Any

import numpy as np
from PIL import Image

from face_ai.engine import DetectedFace, l2_normalize, pad_to_shrink
from face_ai.quality import face_quality

MODEL_NAME = os.environ.get("INSIGHTFACE_MODEL", "buffalo_l")
DET_SIZE = int(os.environ.get("INSIGHTFACE_DET_SIZE", "1280"))
# Selfies hold one large face: a small detector input finds it about 5x faster than DET_SIZE.
SELFIE_DET_SIZE = int(os.environ.get("INSIGHTFACE_SELFIE_DET_SIZE", "640"))
# Longest side of the photo when looking again for a face too close to the camera.
RETRY_MAX_SIDE = 1280
# CPU threads per model run; 0 = ONNX Runtime's default (every core). With several workers on
# one machine, give each a share of the cores instead of letting them all fight for every core.
ONNX_THREADS = int(os.environ.get("ONNX_THREADS", "0"))


def model_version() -> str:
    # Embeddings only depend on the recognition model, not on the detector size.
    return f"insightface-{MODEL_NAME}"


class InsightFaceEngine:
    def __init__(self) -> None:
        from insightface.app import FaceAnalysis

        providers = os.environ.get("ONNX_PROVIDERS", "CPUExecutionProvider").split(",")
        extra: dict[str, Any] = {}
        if ONNX_THREADS > 0:
            import onnxruntime

            opts = onnxruntime.SessionOptions()
            opts.intra_op_num_threads = ONNX_THREADS
            opts.inter_op_num_threads = 1
            extra["sess_options"] = opts
        self._app = FaceAnalysis(
            name=MODEL_NAME,
            allowed_modules=["detection", "recognition"],
            providers=providers,
            **extra,
        )
        # A large det_size keeps small faces at the back of the classroom.
        self._app.prepare(ctx_id=0, det_size=(DET_SIZE, DET_SIZE))
        self.model_version = model_version()

    def analyze(self, image: Image.Image, *, single_face: bool = False) -> list[DetectedFace]:
        size = SELFIE_DET_SIZE if single_face else DET_SIZE
        faces = self._detect(image, (0, 0), size)
        if not faces:
            # A face filling ~40%+ of the frame (a close selfie) is too big for the detector to
            # find. Retry with the photo shrunk inside a padded canvas.
            # Shrink a large photo first: such a face stays far bigger than the recognition
            # input, and the canvas of a full-size class photo would take 500 MB.
            scale = min(1.0, RETRY_MAX_SIDE / max(image.size))
            if scale < 1:
                image = image.resize((round(image.width * scale), round(image.height * scale)))
            padded, offset = pad_to_shrink(image)
            faces = self._detect(padded, offset, size, scale)
        return faces

    def _faces(self, bgr: np.ndarray, size: int) -> list[Any]:
        """FaceAnalysis.get() with a per-call detector input size."""
        from insightface.app.common import Face

        bboxes, kpss = self._app.det_model.detect(bgr, input_size=(size, size))
        rec = self._app.models["recognition"]
        out = []
        for i in range(bboxes.shape[0]):
            face = Face(
                bbox=bboxes[i, 0:4],
                kps=kpss[i] if kpss is not None else None,
                det_score=bboxes[i, 4],
            )
            rec.get(bgr, face)
            out.append(face)
        return out

    def _detect(
        self, image: Image.Image, offset: tuple[int, int], size: int, scale: float = 1.0
    ) -> list[DetectedFace]:
        """scale: how much `image` was shrunk; boxes come back in the pixels before that."""
        bgr = np.asarray(image.convert("RGB"))[:, :, ::-1].copy()
        ox, oy = offset
        results: list[DetectedFace] = []
        for f in self._faces(bgr, size):
            x1, y1, x2, y2 = (float(v) for v in f.bbox)
            results.append(
                DetectedFace(
                    bbox=(
                        (x1 - ox) / scale,
                        (y1 - oy) / scale,
                        (x2 - ox) / scale,
                        (y2 - oy) / scale,
                    ),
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
