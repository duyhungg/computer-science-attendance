"""Sign in with Google: verify the ID token, then find the account it belongs to.

A Google account that matches nobody may sign up, as a student only (ADR 0005): it gets no
class by itself; joining a class needs the lecturer's approval. Lecturer and admin accounts
are still created by an admin, and an existing student code is never handed to a new account.
"""

from __future__ import annotations

import secrets
from dataclasses import dataclass

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import bad_request, conflict, forbidden
from app.core.security import hash_password
from app.models import Role, Student, User
from app.services.audit import audit

_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}


@dataclass(frozen=True)
class GoogleIdentity:
    sub: str
    email: str
    email_verified: bool
    hosted_domain: str | None  # "hd" claim: set only for Google Workspace accounts
    name: str = ""  # display name on the Google account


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
        name=str(claims.get("name", "")).strip(),
    )


def school_code(ident: GoogleIdentity) -> str | None:
    """<student_code>@<school domain>, only for a real Workspace account of that domain."""
    local, _, domain = ident.email.partition("@")
    if not local or domain not in get_settings().student_domains:
        return None
    if ident.hosted_domain != domain:  # a consumer Google account can't claim the school domain
        return None
    return local


def _student_by_code(db: Session, code: str) -> Student | None:
    return db.scalar(select(Student).where(func.lower(Student.student_code) == code.lower()))


def _student_by_school_email(db: Session, ident: GoogleIdentity) -> User | None:
    code = school_code(ident)
    student = _student_by_code(db, code) if code else None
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


def _not_linked(ident: GoogleIdentity) -> HTTPException:
    # Naming the Google account helps when the browser has several signed in.
    # Returned to the caller only (their own address), never logged.
    return forbidden(
        f"Tài khoản Google {ident.email or 'này'} chưa được liên kết với tài khoản nào. "
        "Nếu bạn có nhiều tài khoản Google, hãy chọn đúng tài khoản đã liên kết; "
        "nếu chưa liên kết, đăng nhập bằng mật khẩu một lần rồi chọn “Liên kết Google” "
        "trong trang Tài khoản & bảo mật."
    )


def _can_sign_up(ident: GoogleIdentity) -> bool:
    return get_settings().google_self_signup and ident.email_verified and bool(ident.email)


def sign_in(db: Session, ident: GoogleIdentity) -> User | None:
    """The account for this Google identity, linked on first use (audited in `link`).

    None: no account matches and the person may sign up as a student (ADR 0005). A school
    Workspace account already carries its student code, so it is signed up right away.
    """
    user = find_user(db, ident)
    if user is not None:
        if not user.is_active:
            raise forbidden("Tài khoản này đã bị khoá. Vui lòng liên hệ quản trị viên.")
        link(db, user, ident)
        return user
    if not _can_sign_up(ident):
        raise _not_linked(ident)
    code = school_code(ident)
    if code is not None:  # find_user found no student with this code
        return _create_student(db, ident, code.upper(), ident.name or code.upper())
    return None


def sign_up(db: Session, ident: GoogleIdentity, student_code: str, full_name: str) -> User:
    """A new student account for a Google account that matched nobody (ADR 0005)."""
    if find_user(db, ident) is not None:
        raise conflict("Tài khoản Google này đã có tài khoản, hãy đăng nhập lại")
    if not _can_sign_up(ident):
        raise _not_linked(ident)
    school = school_code(ident)
    if school is not None and school.lower() != student_code.lower():
        raise bad_request("MSSV phải trùng với email trường của bạn")
    if _student_by_code(db, student_code) is not None:
        # Never hand an existing student's account (and attendance) to whoever types the code.
        raise conflict(
            "MSSV này đã có tài khoản. Hãy đăng nhập bằng mật khẩu rồi liên kết Google, "
            "hoặc báo giảng viên nếu đây không phải tài khoản của bạn."
        )
    return _create_student(db, ident, student_code.strip(), full_name.strip())


def _create_student(db: Session, ident: GoogleIdentity, code: str, full_name: str) -> User:
    user = User(
        email=ident.email,
        # Google is the way in; the password is random until the student sets one.
        password_hash=hash_password(secrets.token_urlsafe(32)),
        full_name=full_name,
        role=Role.STUDENT,
        google_sub=ident.sub,
    )
    try:
        with db.begin_nested():
            db.add(user)
            db.flush()
            db.add(Student(user_id=user.id, student_code=code, full_name=full_name))
            db.flush()
    except IntegrityError as exc:  # the same code or email signed up a moment ago
        raise conflict("MSSV hoặc email này vừa được đăng ký, hãy thử đăng nhập lại") from exc
    audit(db, user.id, "signup_google", "user", user.id)
    return user
