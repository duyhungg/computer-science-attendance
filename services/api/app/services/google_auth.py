"""Sign in with Google: verify the ID token, then find the existing account it belongs to.

Accounts are never created here: a Google account only opens an account that already exists
(created by an admin or by a roster import), otherwise anybody with a Gmail could get in.
"""

from __future__ import annotations

import secrets
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import conflict, forbidden
from app.core.security import hash_password
from app.models import Student, User
from app.services.audit import audit

_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}


@dataclass(frozen=True)
class GoogleIdentity:
    sub: str
    email: str
    email_verified: bool
    hosted_domain: str | None  # "hd" claim: set only for Google Workspace accounts


class InvalidGoogleToken(Exception):
    pass


def verify_token(credential: str) -> GoogleIdentity:
    """Check signature, audience, issuer and expiry with Google's public keys."""
    client_id = get_settings().google_client_id
    if not client_id:
        raise InvalidGoogleToken("Google sign-in is not configured")
    from google.auth.transport import requests as google_requests
    from google.oauth2 import id_token

    try:
        claims = id_token.verify_oauth2_token(credential, google_requests.Request(), client_id)
    except ValueError as exc:  # bad signature, wrong audience, expired...
        raise InvalidGoogleToken(str(exc)) from exc
    if claims.get("iss") not in _ISSUERS:
        raise InvalidGoogleToken("wrong issuer")
    return GoogleIdentity(
        sub=str(claims["sub"]),
        email=str(claims.get("email", "")).lower(),
        email_verified=bool(claims.get("email_verified")),
        hosted_domain=(str(claims["hd"]).lower() if claims.get("hd") else None),
    )


def _student_by_school_email(db: Session, ident: GoogleIdentity) -> User | None:
    """<student_code>@<school domain>, only for a real Workspace account of that domain."""
    local, _, domain = ident.email.partition("@")
    if not local or domain not in get_settings().student_domains:
        return None
    if ident.hosted_domain != domain:  # a consumer Google account can't claim the school domain
        return None
    student = db.scalar(select(Student).where(func.lower(Student.student_code) == local))
    return student.user if student else None


def find_user(db: Session, ident: GoogleIdentity) -> User | None:
    user = db.scalar(select(User).where(User.google_sub == ident.sub))
    if user is not None:
        return user
    if not ident.email_verified:
        return None
    return db.scalar(select(User).where(User.email == ident.email)) or _student_by_school_email(
        db, ident
    )


def _retire_generated_password(user: User) -> None:
    """A password printed for a roster import must not stay valid once Google is in use."""
    if user.must_change_password:
        user.password_hash = hash_password(secrets.token_urlsafe(32))
        user.must_change_password = False
        user.token_version += 1


def link(db: Session, user: User, ident: GoogleIdentity) -> None:
    if user.google_sub == ident.sub:
        return
    if user.google_sub is not None:
        raise conflict("Tài khoản này đã liên kết với một tài khoản Google khác")
    other = db.scalar(select(User.id).where(User.google_sub == ident.sub))
    if other is not None:
        raise conflict("Tài khoản Google này đã liên kết với người dùng khác")
    user.google_sub = ident.sub
    _retire_generated_password(user)
    audit(db, user.id, "link_google", "user", user.id)


def sign_in(db: Session, ident: GoogleIdentity) -> User:
    """The account for this Google identity; links it on first use (audited in `link`)."""
    user = find_user(db, ident)
    if user is None or not user.is_active:
        # Naming the Google account helps when the browser has several signed in.
        # Returned to the caller only (their own address), never logged.
        raise forbidden(
            f"Tài khoản Google {ident.email or 'này'} chưa được liên kết với tài khoản nào. "
            "Nếu bạn có nhiều tài khoản Google, hãy chọn đúng tài khoản đã liên kết; "
            "nếu chưa liên kết, đăng nhập bằng mật khẩu một lần rồi chọn “Liên kết Google” "
            "trong trang Tài khoản & bảo mật."
        )
    link(db, user, ident)
    return user
