"""Classes students can ask to join, and their join requests (ADR 0005)

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-19 21:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "classes",
        sa.Column("allow_join_requests", sa.Boolean(), nullable=False, server_default="false"),
    )
    op.create_table(
        "join_requests",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "class_id",
            sa.Integer(),
            sa.ForeignKey("classes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "student_id",
            sa.Integer(),
            sa.ForeignKey("students.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("message", sa.String(length=300), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "decided_by",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.UniqueConstraint("class_id", "student_id"),
    )
    op.create_index("ix_join_requests_class_id", "join_requests", ["class_id"])
    op.create_index("ix_join_requests_student_id", "join_requests", ["student_id"])


def downgrade() -> None:
    op.drop_index("ix_join_requests_student_id", table_name="join_requests")
    op.drop_index("ix_join_requests_class_id", table_name="join_requests")
    op.drop_table("join_requests")
    op.drop_column("classes", "allow_join_requests")
