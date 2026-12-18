from collections.abc import Callable
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.security import decode_token
from app.models import Role, User

oauth2 = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login")

DB = Annotated[Session, Depends(get_db)]


def get_current_user(db: DB, token: Annotated[str, Depends(oauth2)]) -> User:
    try:
        payload = decode_token(token, "access")
    except jwt.PyJWTError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Phiên đăng nhập không hợp lệ") from exc
    user = db.get(User, int(payload["sub"]))
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Tài khoản không hợp lệ")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_role(*roles: Role) -> Callable[[User], User]:
    def checker(user: CurrentUser) -> User:
        if user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Không có quyền truy cập")
        # Generated passwords were handed out on paper: only /auth/* works until changed.
        if user.must_change_password:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                "Cần đổi mật khẩu trước khi tiếp tục",
                headers={"X-Password-Change-Required": "1"},
            )
        return user

    return checker


AdminUser = Annotated[User, Depends(require_role(Role.ADMIN))]
LecturerUser = Annotated[User, Depends(require_role(Role.LECTURER, Role.ADMIN))]
StudentUser = Annotated[User, Depends(require_role(Role.STUDENT))]
