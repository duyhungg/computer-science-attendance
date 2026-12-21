"""Bootstrap helpers: `python -m app.cli create-admin EMAIL "Full name"`.

Sign-in is Google only (ADR 0006): EMAIL must be a Google account (Gmail or school Google
Workspace) that the admin signs in with. An existing account with that email becomes admin.
"""

import sys

from sqlalchemy import select

from app.core.db import get_sessionmaker
from app.models import Role, User
from app.services.audit import audit


def create_admin(email: str, name: str) -> None:
    email = email.strip().lower()
    db = get_sessionmaker()()
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(email=email, full_name=name, role=Role.ADMIN)
        db.add(user)
        db.flush()
        audit(db, None, "create", "user", user.id, after={"role": Role.ADMIN, "via": "cli"})
        print("Created an admin account. Sign in with Google using that email.")
    elif user.role == Role.STUDENT:
        # A student row hangs off this account: changing its role would orphan attendance data.
        print("That email belongs to a student account; use another email for the admin.")
        sys.exit(1)
    else:
        before = user.role
        user.role = Role.ADMIN
        user.is_active = True
        audit(
            db,
            None,
            "update",
            "user",
            user.id,
            before={"role": before},
            after={"role": Role.ADMIN, "via": "cli"},
        )
        print("That account is now an admin. Sign in with Google using that email.")
    db.commit()


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "create-admin":
        create_admin(sys.argv[2], sys.argv[3])
    else:
        print(__doc__)
        sys.exit(1)
