"""Appeals get the lecturer's answer and when it was resolved

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-19 23:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("appeals", sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("appeals", sa.Column("response", sa.String(length=1000), nullable=True))
    op.create_index("ix_appeals_session_id", "appeals", ["session_id"])
    op.create_index("ix_appeals_student_id", "appeals", ["student_id"])


def downgrade() -> None:
    op.drop_index("ix_appeals_student_id", table_name="appeals")
    op.drop_index("ix_appeals_session_id", table_name="appeals")
    op.drop_column("appeals", "response")
    op.drop_column("appeals", "resolved_at")
