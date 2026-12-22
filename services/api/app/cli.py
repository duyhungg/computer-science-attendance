"""Bootstrap helpers:

    python -m app.cli create-admin EMAIL "Full name"
    python -m app.cli reset-data [--yes]

reset-data deletes every class, student, lecturer and their data, keeping only admin
accounts. Without --yes it only prints what would be deleted.

Sign-in is Google only (ADR 0006): EMAIL must be a Google account (Gmail or school Google
Workspace) that the admin signs in with. An existing account with that email becomes admin.
"""

import sys

from sqlalchemy import delete, func, select, text

from app.core.db import Base, get_sessionmaker
from app.models import Class, ClassSession, EnrollmentJob, Role, SessionPhoto, Student, User
from app.services.audit import audit
from app.services.photo_images import preview_key
from app.storage import get_storage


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


def reset_data(confirm: bool) -> dict[str, int]:
    """Empty the database except admin accounts, then delete the stored photos.

    Returns what was (or, without confirm, would be) deleted.
    """
    db = get_sessionmaker()()
    try:
        admins = db.scalar(select(func.count()).select_from(User).where(User.role == Role.ADMIN))
        if not admins:
            print("No admin account: refusing, nobody could sign in afterwards.")
            sys.exit(1)

        def count(model: type[Base], *where: object) -> int:
            return db.scalar(select(func.count()).select_from(model).where(*where)) or 0  # type: ignore[arg-type]

        counts = {
            "admins_kept": admins,
            "accounts": count(User, User.role != Role.ADMIN),
            "students": count(Student),
            "classes": count(Class),
            "sessions": count(ClassSession),
            "photos": count(SessionPhoto),
        }
        print("\n".join(f"  {k}: {v}" for k, v in counts.items()))
        if not confirm:
            print("Dry run: nothing deleted. Back up first, then run again with --yes.")
            return counts

        keys = [k for k in db.scalars(select(SessionPhoto.storage_key)) if k]
        previews = [preview_key(k) for k in keys]
        for job_keys in db.scalars(select(EnrollmentJob.storage_keys)):
            keys.extend(job_keys or [])
        # Every table but users. No CASCADE: a table missing from this list makes TRUNCATE
        # fail instead of silently emptying users along with it.
        tables = ", ".join(t.name for t in Base.metadata.sorted_tables if t.name != "users")
        db.execute(text(f"TRUNCATE {tables} RESTART IDENTITY"))
        db.execute(delete(User).where(User.role != Role.ADMIN))
        audit(db, None, "reset", "system", "all", after={**counts, "via": "cli"})
        db.commit()
    finally:
        db.close()

    storage, failed = get_storage(), 0
    for key in keys:
        try:
            storage.delete(key)
        except Exception:  # noqa: BLE001 - keep going; report how many are left
            failed += 1
    counts["files_deleted"] = len(keys) - failed
    for key in previews:  # not counted: an older photo has none
        try:
            storage.delete(key)
        except Exception:  # noqa: BLE001
            failed += 1
    print(f"Deleted. Files removed: {counts['files_deleted']}, could not remove: {failed}")
    return counts


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "create-admin":
        create_admin(sys.argv[2], sys.argv[3])
    elif sys.argv[1:2] == ["reset-data"] and sys.argv[2:] in ([], ["--yes"]):
        reset_data(confirm=sys.argv[2:] == ["--yes"])
    else:
        print(__doc__)
        sys.exit(1)
