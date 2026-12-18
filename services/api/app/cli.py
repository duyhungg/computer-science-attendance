"""Bootstrap helpers: `python -m app.cli create-admin EMAIL PASSWORD NAME`."""

import sys

from app.core.db import get_sessionmaker
from app.core.security import hash_password
from app.models import Role, User


def create_admin(email: str, password: str, name: str) -> None:
    db = get_sessionmaker()()
    db.add(
        User(
            email=email.lower(),
            password_hash=hash_password(password),
            full_name=name,
            role=Role.ADMIN,
        )
    )
    db.commit()
    print(f"Created admin {email}")


if __name__ == "__main__":
    if len(sys.argv) == 5 and sys.argv[1] == "create-admin":
        create_admin(*sys.argv[2:5])
    else:
        print(__doc__)
        sys.exit(1)
