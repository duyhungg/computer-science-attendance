"""Sign-in is Google only (ADR 0006): drop password hashes and the change-password flag

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-21 21:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_column("users", "must_change_password")
    op.drop_column("users", "password_hash")


def downgrade() -> None:
    # The hashes are gone for good: "!" never matches a password, so no one can sign in with one.
    op.add_column(
        "users",
        sa.Column("password_hash", sa.String(length=255), server_default="!", nullable=False),
    )
    op.add_column(
        "users",
        sa.Column("must_change_password", sa.Boolean(), server_default="false", nullable=False),
    )
