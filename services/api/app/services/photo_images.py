"""Smaller images made from a class photo: the preview shown in the app, and the face sheet.

Cut-out faces are biometric data and are never stored (CLAUDE.md §4): the sheet is built when
the lecturer opens the round and only goes into that response.
"""

from __future__ import annotations

import io
from collections.abc import Sequence

from PIL import Image

PREVIEW_MAX_SIDE = 1600
# Layout of the face sheet. The web app relies on it: apps/web/src/components/FaceTile.tsx.
FACE_TILE = 128
FACE_COLUMNS = 8
# Room around the detected box, as a share of its longer side: hair and chin help to recognise.
FACE_MARGIN = 0.35


def preview_key(storage_key: str) -> str:
    return f"{storage_key}-preview"


def stored_keys(storage_key: str) -> list[str]:
    """Everything kept for one photo. The preview is always listed: one may have been written
    by a job that failed before it could record it."""
    return [storage_key, preview_key(storage_key)]


def _jpeg(img: Image.Image, quality: int) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality)
    return buf.getvalue()


def preview_jpeg(img: Image.Image) -> bytes:
    small = img.copy()
    small.thumbnail((PREVIEW_MAX_SIDE, PREVIEW_MAX_SIDE))
    return _jpeg(small, 80)


def face_sheet(img: Image.Image, boxes: Sequence[Sequence[float]]) -> bytes:
    """One JPEG with a square tile per face, in the order given, FACE_COLUMNS per row."""
    rows = max(1, -(-len(boxes) // FACE_COLUMNS))
    sheet = Image.new("RGB", (FACE_COLUMNS * FACE_TILE, rows * FACE_TILE), (226, 226, 226))
    for i, (x1, y1, x2, y2) in enumerate(boxes):
        half = max(x2 - x1, y2 - y1) * (0.5 + FACE_MARGIN)
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
        # crop() pads with black outside the photo: keep the square inside it where it fits.
        half = max(1.0, min(half, img.width / 2, img.height / 2))
        cx = min(max(cx, half), img.width - half)
        cy = min(max(cy, half), img.height - half)
        tile = img.crop((round(cx - half), round(cy - half), round(cx + half), round(cy + half)))
        tile = tile.resize((FACE_TILE, FACE_TILE), Image.Resampling.LANCZOS)
        sheet.paste(tile, ((i % FACE_COLUMNS) * FACE_TILE, (i // FACE_COLUMNS) * FACE_TILE))
    return _jpeg(sheet, 85)
