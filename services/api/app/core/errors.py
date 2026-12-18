from fastapi import HTTPException, status


def not_found(what: str = "Không tìm thấy") -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, what)


def forbidden(what: str = "Không có quyền truy cập") -> HTTPException:
    return HTTPException(status.HTTP_403_FORBIDDEN, what)


def bad_request(what: str) -> HTTPException:
    return HTTPException(status.HTTP_400_BAD_REQUEST, what)


def conflict(what: str) -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, what)
