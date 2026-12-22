from __future__ import annotations

import io
from dataclasses import dataclass
from functools import lru_cache
from typing import Protocol

import numpy as np
from numpy.typing import NDArray
from PIL import Image, ImageOps

try:  # HEIC photos from iPhones
    from pillow_heif import register_heif_opener

    register_heif_opener()
except ImportError:  # pragma: no cover
    pass

EMBEDDING_DIM = 512


@dataclass(frozen=True)
class DetectedFace:
    """One face found in an image.

    bbox is (x1, y1, x2, y2) in pixels of the oriented image.
    embedding is L2-normalised, shape (EMBEDDING_DIM,).
    quality is in [0, 1]; faces below the configured minimum are not matched.
    """

    bbox: tuple[float, float, float, float]
    det_score: float
    quality: float
    embedding: NDArray[np.float32]


class FaceEngine(Protocol):
    model_version: str

    def analyze(self, image: Image.Image, *, single_face: bool = False) -> list[DetectedFace]:
        """Detect, align and embed every face in the image.

        single_face: the image is a close-up of one person (an enrollment selfie). The engine
        may then use a cheaper detector setting; embeddings stay comparable either way.
        """
        ...


# Class photos keep their full size: the detector shrinks its own input, but every face is cut
# from this image for recognition, and shrinking it first blurs the back rows (ADR 0008). The cap
# only guards the worker's memory against 48-megapixel phones.
CLASS_PHOTO_MAX_SIDE = 6000


def load_image(data: bytes, max_side: int = CLASS_PHOTO_MAX_SIDE) -> Image.Image:
    """Decode bytes, apply EXIF orientation and cap the longest side."""
    img = Image.open(io.BytesIO(data))
    img = ImageOps.exif_transpose(img).convert("RGB")
    scale = max_side / max(img.size)
    if scale < 1:
        img = img.resize((round(img.width * scale), round(img.height * scale)))
    return img


def pad_to_shrink(image: Image.Image, factor: float = 2.5) -> tuple[Image.Image, tuple[int, int]]:
    """Centre `image` on a neutral canvas `factor` times larger.

    Detectors run at a fixed input size and miss faces that fill most of the frame (close-up
    selfies). Padding makes such a face relatively smaller. Returns the canvas and the (x, y)
    offset to subtract from boxes found on it.
    """
    w, h = image.size
    cw, ch = round(w * factor), round(h * factor)
    canvas = Image.new("RGB", (cw, ch), (128, 128, 128))
    offset = ((cw - w) // 2, (ch - h) // 2)
    canvas.paste(image.convert("RGB"), offset)
    return canvas, offset


def l2_normalize(v: NDArray[np.float32]) -> NDArray[np.float32]:
    n = float(np.linalg.norm(v))
    return (v / n).astype(np.float32) if n > 0 else v.astype(np.float32)


class FakeEngine:
    """Deterministic engine for tests and local development without models.

    The image is split into vertical stripes of solid colour; each stripe whose
    colour is not white counts as one face. The embedding is derived from the
    colour, so the same colour always gives the same identity.
    """

    model_version = "fake-1"

    def analyze(self, image: Image.Image, *, single_face: bool = False) -> list[DetectedFace]:
        arr = np.asarray(image.convert("RGB"))
        h, w, _ = arr.shape
        row = arr[h // 2]
        faces: list[DetectedFace] = []
        start = 0
        for x in range(1, w + 1):
            if x == w or not np.array_equal(row[x], row[start]):
                colour = tuple(int(c) for c in row[start])
                if colour != (255, 255, 255) and x - start >= 4:
                    faces.append(
                        DetectedFace(
                            bbox=(float(start), 0.0, float(x), float(h)),
                            det_score=0.99,
                            quality=1.0,
                            embedding=self._embedding_for(colour),
                        )
                    )
                start = x
        return faces

    @staticmethod
    def _embedding_for(colour: tuple[int, ...]) -> NDArray[np.float32]:
        seed = colour[0] * 65536 + colour[1] * 256 + colour[2]
        rng = np.random.default_rng(seed)
        return l2_normalize(rng.standard_normal(EMBEDDING_DIM).astype(np.float32))


def model_version_for(name: str) -> str:
    """The model_version an engine would report, without loading any model."""
    if name == "fake":
        return FakeEngine.model_version
    if name == "insightface":
        from face_ai.insightface_engine import model_version

        return model_version()
    raise ValueError(f"Unknown face engine: {name}")


@lru_cache(maxsize=2)
def get_engine(name: str) -> FaceEngine:
    """Return a cached engine instance. name: 'insightface' or 'fake'."""
    if name == "fake":
        return FakeEngine()
    if name == "insightface":
        from face_ai.insightface_engine import InsightFaceEngine

        return InsightFaceEngine()
    raise ValueError(f"Unknown face engine: {name}")
