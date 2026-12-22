from fastapi import UploadFile

from app.core.config import get_settings
from app.core.errors import bad_request

# magic bytes -> content type; never trust the file extension
_SIGNATURES: list[tuple[bytes, int, str]] = [
    (b"\xff\xd8\xff", 0, "image/jpeg"),
    (b"\x89PNG\r\n\x1a\n", 0, "image/png"),
    (b"ftypheic", 4, "image/heic"),
    (b"ftypheix", 4, "image/heic"),
    (b"ftypmif1", 4, "image/heic"),
]


def sniff_type(data: bytes) -> str | None:
    for sig, offset, ctype in _SIGNATURES:
        if data[offset : offset + len(sig)] == sig:
            return ctype
    return None


def read_image(upload: UploadFile) -> tuple[bytes, str]:
    """Blocking: call it from a plain `def` handler, which FastAPI runs in a thread."""
    limit = get_settings().max_upload_mb * 1024 * 1024
    data = upload.file.read(limit + 1)
    if len(data) > limit:
        raise bad_request(f"Ảnh vượt quá {get_settings().max_upload_mb} MB")
    ctype = sniff_type(data)
    if ctype is None:
        raise bad_request("Chỉ nhận ảnh JPEG, PNG hoặc HEIC")
    return data, ctype
