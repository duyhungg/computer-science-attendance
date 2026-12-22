"""Class photos get a small preview, so phones do not download the original to show it

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-22 23:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Older photos have none: the app shows their original.
    op.add_column(
        "session_photos",
        sa.Column("has_preview", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("session_photos", "has_preview")
