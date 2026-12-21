import jwt
from fastapi import APIRouter, HTTPException, Request, status
from sqlalchemy import select

from app.core import ratelimit
from app.core.config import get_settings
from app.core.deps import DB, CurrentUser
from app.core.security import create_token, decode_token
from app.models import Student, User
from app.schemas import (
    AuthProvidersOut,
    GoogleCodeIn,
    GoogleCredentialIn,
    GoogleCredentialOut,
    GoogleSignInOut,
    GoogleSignupHint,
    GoogleSignupIn,
    MeOut,
    RefreshIn,
    TokenPair,
)
from app.services import google_auth

router = APIRouter(prefix="/auth", tags=["auth"])


def _tokens(user: User) -> TokenPair:
    return TokenPair(
        access_token=create_token(user.id, user.role, "access"),
        refresh_token=create_token(user.id, user.role, "refresh", user.token_version),
    )


@router.get("/providers", response_model=AuthProvidersOut)
def providers() -> AuthProvidersOut:
    """Which sign-in methods the login page should show (the Google client id is public)."""
    return AuthProvidersOut(
        google_client_id=get_settings().google_client_id or None,
        google_code_flow=google_auth.code_flow_enabled(),
    )


def _google_identity(credential: str) -> google_auth.GoogleIdentity:
    try:
        return google_auth.verify_token(credential)
    except google_auth.InvalidGoogleToken as exc:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, "Đăng nhập Google không hợp lệ, vui lòng thử lại"
        ) from exc


@router.post("/google/code", response_model=GoogleCredentialOut)
def google_code(body: GoogleCodeIn, request: Request) -> GoogleCredentialOut:
    """Exchange the code from the app's own Google button for a verified ID token."""
    ratelimit.check("login-ip", ratelimit.client_ip(request), get_settings().rate_login_per_ip)
    if not google_auth.code_flow_enabled():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Đăng nhập Google chưa được cấu hình")
    try:
        credential = google_auth.exchange_code(body.code, body.redirect_uri)
        return GoogleCredentialOut(credential=credential)
    except google_auth.InvalidGoogleToken as exc:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, "Đăng nhập Google không hợp lệ, vui lòng thử lại"
        ) from exc


@router.post("/google", response_model=GoogleSignInOut)
def login_google(body: GoogleCredentialIn, request: Request, db: DB) -> GoogleSignInOut:
    """Tokens, or `signup` when the Google account is new: then POST /auth/google/signup."""
    ratelimit.check("login-ip", ratelimit.client_ip(request), get_settings().rate_login_per_ip)
    ident = _google_identity(body.credential)
    user = google_auth.sign_in(db, ident)
    db.commit()
    if user is None:
        return GoogleSignInOut(signup=GoogleSignupHint(email=ident.email, full_name=ident.name))
    return GoogleSignInOut(**_tokens(user).model_dump())


@router.post("/google/signup", response_model=TokenPair, status_code=201)
def signup_google(body: GoogleSignupIn, request: Request, db: DB) -> TokenPair:
    """Create a student account for a new Google account (ADR 0005)."""
    ratelimit.check("login-ip", ratelimit.client_ip(request), get_settings().rate_login_per_ip)
    user = google_auth.sign_up(
        db, _google_identity(body.credential), body.student_code, body.full_name
    )
    db.commit()
    return _tokens(user)


@router.post("/refresh", response_model=TokenPair)
def refresh(body: RefreshIn, db: DB) -> TokenPair:
    try:
        payload = decode_token(body.refresh_token, "refresh")
    except jwt.PyJWTError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Phiên đăng nhập hết hạn") from exc
    user = db.get(User, int(payload["sub"]))
    if user is None or not user.is_active or payload.get("ver", 0) != user.token_version:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Phiên đăng nhập hết hạn")
    return _tokens(user)


@router.get("/me", response_model=MeOut)
def me(user: CurrentUser, db: DB) -> MeOut:
    student = db.scalar(select(Student).where(Student.user_id == user.id))
    return MeOut(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        student_id=student.id if student else None,
        student_code=student.student_code if student else None,
        google_linked=user.google_sub is not None,
    )
