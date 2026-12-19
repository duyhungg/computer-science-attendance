"""Sign in with Google. Google's token check is replaced by a fake that maps a test
"credential" string to an identity; everything after it (matching, linking, tokens) is real."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.models import AuditLog, Role, User
from app.services import google_auth
from app.services.google_auth import GoogleIdentity, InvalidGoogleToken
from tests.conftest import login
from tests.test_flow import API, setup_class

IDENTITIES = {
    "tok-lecturer": GoogleIdentity("g-lect", "gv@school.edu", True, "school.edu"),
    "tok-student-school": GoogleIdentity("g-sv1", "sv001@st.school.edu", True, "st.school.edu"),
    "tok-consumer-fake-school": GoogleIdentity("g-evil", "sv002@st.school.edu", True, None),
    "tok-personal": GoogleIdentity("g-personal", "someone@gmail.com", True, None),
    "tok-unverified": GoogleIdentity("g-unv", "sv3@school.edu", False, None),
    "tok-new-school": GoogleIdentity(
        "g-new", "sv555@st.school.edu", True, "st.school.edu", "Nguyễn Văn Năm"
    ),
    "tok-new-personal": GoogleIdentity("g-np", "newbie@gmail.com", True, None, "Trần Thị Mới"),
}
CRED = "x" * 20  # min length of GoogleCredentialIn


@pytest.fixture(autouse=True)
def fake_google(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    def verify(credential: str) -> GoogleIdentity:
        key = credential.removeprefix(CRED)
        if key not in IDENTITIES:
            raise InvalidGoogleToken("bad")
        return IDENTITIES[key]

    monkeypatch.setattr(google_auth, "verify_token", verify)
    monkeypatch.setattr(
        get_settings(), "google_client_id", "test-client.apps.googleusercontent.com"
    )
    monkeypatch.setattr(get_settings(), "google_student_domains", "st.school.edu")
    yield


def google(client: TestClient, key: str, headers: dict[str, str] | None = None, path: str = ""):
    return client.post(f"{API}/auth/google{path}", json={"credential": CRED + key}, headers=headers)


def bearer(r) -> dict[str, str]:  # type: ignore[no-untyped-def]
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_providers_exposes_only_the_public_client_id(client: TestClient) -> None:
    body = client.get(f"{API}/auth/providers").json()
    assert body == {"google_client_id": "test-client.apps.googleusercontent.com"}


def test_lecturer_signs_in_by_matching_email_and_gets_linked(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    h = bearer(google(client, "tok-lecturer"))
    me = client.get(f"{API}/auth/me", headers=h).json()
    assert me["email"] == "gv@school.edu" and me["google_linked"] is True
    assert client.get(f"{API}/classes", headers=h).status_code == 200
    # Linked by Google id from now on, even if the Google email changes later.
    IDENTITIES["tok-lecturer-renamed"] = GoogleIdentity("g-lect", "new@else.com", True, None)
    assert google(client, "tok-lecturer-renamed").status_code == 200
    db = get_sessionmaker()()
    assert db.scalar(select(AuditLog).where(AuditLog.action == "link_google")) is not None
    db.close()


def test_student_with_school_workspace_email_matches_student_code(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    h = bearer(google(client, "tok-student-school"))
    assert client.get(f"{API}/auth/me", headers=h).json()["student_code"] == "SV001"


def test_school_domain_without_workspace_claim_cannot_claim_the_code(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    # A consumer Google account using a school-looking address has no "hd" claim: it does not
    # open SV002's account, and signing up cannot take that code either.
    r = google(client, "tok-consumer-fake-school")
    assert r.status_code == 200 and r.json()["access_token"] is None
    assert r.json()["signup"]["email"] == "sv002@st.school.edu"
    taken = signup(client, "tok-consumer-fake-school", "sv002")
    assert taken.status_code == 409


def test_unknown_or_unverified_google_account(client, admin_headers, monkeypatch) -> None:
    setup_class(client, admin_headers)
    assert google(client, "tok-unverified").status_code == 403
    assert google(client, "not-a-token").status_code == 401
    monkeypatch.setattr(get_settings(), "google_self_signup", False)
    refused = google(client, "tok-personal")
    assert refused.status_code == 403
    assert "someone@gmail.com" in refused.json()["detail"]  # says which Google account was used
    assert signup(client, "tok-personal", "SV900").status_code == 403
    db = get_sessionmaker()()
    assert db.scalars(select(User).where(User.google_sub.is_not(None))).all() == []
    db.close()


def signup(client: TestClient, key: str, code: str, name: str = "Người Mới"):  # type: ignore[no-untyped-def]
    return client.post(
        f"{API}/auth/google/signup",
        json={"credential": CRED + key, "student_code": code, "full_name": name},
    )


def test_new_google_account_signs_up_as_a_student(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    first = google(client, "tok-new-personal").json()
    assert first["access_token"] is None
    assert first["signup"] == {"email": "newbie@gmail.com", "full_name": "Trần Thị Mới"}
    assert signup(client, "tok-new-personal", "bad code!").status_code == 422
    r = signup(client, "tok-new-personal", "SV100", "Trần Thị Mới")
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    me = client.get(f"{API}/auth/me", headers=h).json()
    assert me["role"] == "student" and me["student_code"] == "SV100"
    assert me["google_linked"] is True and me["must_change_password"] is False
    # No class by itself, and no lecturer rights.
    assert client.get(f"{API}/students/me/attendance", headers=h).json() == []
    assert client.get(f"{API}/classes", headers=h).status_code == 403
    # From now on Google signs straight in; signing up again is refused.
    assert bearer(google(client, "tok-new-personal"))
    assert signup(client, "tok-new-personal", "SV101").status_code == 409
    db = get_sessionmaker()()
    assert db.scalar(select(AuditLog).where(AuditLog.action == "signup_google")) is not None
    db.close()


def test_new_school_workspace_account_is_created_from_its_email(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    # The code must match the school address when signing up that way...
    assert signup(client, "tok-new-school", "SV556").status_code == 400
    # ...and plain sign-in creates it right away.
    h = bearer(google(client, "tok-new-school"))
    me = client.get(f"{API}/auth/me", headers=h).json()
    assert me["student_code"] == "SV555" and me["full_name"] == "Nguyễn Văn Năm"


def test_disabled_account_is_told_so(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    with get_sessionmaker()() as db:
        db.execute(update(User).where(User.email == "sv1@school.edu").values(is_active=False))
        db.commit()
    r = google(client, "tok-student-school")
    assert r.status_code == 403 and "khoá" in r.json()["detail"]


def test_personal_gmail_after_linking(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    h = login(client, "sv2@school.edu", "student-123")
    assert google(client, "tok-personal", headers=h, path="/link").status_code == 200
    h2 = bearer(google(client, "tok-personal"))
    assert client.get(f"{API}/auth/me", headers=h2).json()["student_code"] == "SV002"
    # The same Google account cannot be linked to a second user.
    other = login(client, "sv3@school.edu", "student-123")
    assert google(client, "tok-personal", headers=other, path="/link").status_code == 409
    # Linking needs a signed-in user.
    assert google(client, "tok-personal", path="/link").status_code == 401


def test_google_sign_in_retires_a_generated_password(client, admin_headers) -> None:
    setup_class(client, admin_headers)
    db = get_sessionmaker()()
    user = db.scalar(select(User).where(User.email == "sv1@school.edu"))
    assert user is not None
    user.must_change_password = True  # as for a roster import
    db.commit()
    db.close()
    h = bearer(google(client, "tok-student-school"))
    me = client.get(f"{API}/auth/me", headers=h).json()
    assert me["must_change_password"] is False
    assert client.get(f"{API}/students/me/attendance", headers=h).status_code == 200
    r = client.post(
        f"{API}/auth/login", data={"username": "sv1@school.edu", "password": "student-123"}
    )
    assert r.status_code == 401  # the printed password no longer works


def test_disabled_when_no_client_id(client, monkeypatch) -> None:
    monkeypatch.setattr(get_settings(), "google_client_id", "")
    assert client.get(f"{API}/auth/providers").json() == {"google_client_id": None}


def test_verify_token_rejects_bad_tokens(monkeypatch) -> None:
    from google.oauth2 import id_token

    monkeypatch.undo()  # the real verify_token, but with Google's check stubbed below
    monkeypatch.setattr(get_settings(), "google_client_id", "cid")

    def bad(*_a: object, **_k: object) -> dict[str, object]:
        raise ValueError("Token expired")

    monkeypatch.setattr(id_token, "verify_oauth2_token", bad)
    with pytest.raises(InvalidGoogleToken):
        google_auth.verify_token("t")

    def wrong_issuer(*_a: object, **_k: object) -> dict[str, object]:
        return {"iss": "evil.example", "sub": "1", "email": "a@b.c", "email_verified": True}

    monkeypatch.setattr(id_token, "verify_oauth2_token", wrong_issuer)
    with pytest.raises(InvalidGoogleToken):
        google_auth.verify_token("t")


def test_student_domains_tolerate_at_sign_and_spaces(monkeypatch) -> None:
    monkeypatch.setattr(get_settings(), "google_student_domains", " @St.School.edu , b.edu,, ")
    assert get_settings().student_domains == {"st.school.edu", "b.edu"}


@pytest.mark.parametrize("key", ["tok-lecturer", "tok-student-school"])
def test_second_google_sign_in_uses_the_stored_link(client, admin_headers, key) -> None:
    setup_class(client, admin_headers)
    with get_sessionmaker()() as db:  # students as created by a roster import
        db.execute(update(User).where(User.role == Role.STUDENT).values(must_change_password=True))
        db.commit()
    first = google(client, key)
    assert first.status_code == 200, first.text
    for _ in range(2):  # log out, sign in again with the same Google account
        again = google(client, key)
        assert again.status_code == 200, again.text
