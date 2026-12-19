"""Weekly class timetable, its exceptions, and sessions linked to a meeting (ADR 0004)

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-19 18:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "class_schedules",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "class_id",
            sa.Integer(),
            sa.ForeignKey("classes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("weekday", sa.SmallInteger(), nullable=False),
        sa.Column("start_time", sa.Time(), nullable=False),
        sa.Column("end_time", sa.Time(), nullable=False),
        sa.Column("room", sa.String(length=50), nullable=True),
        sa.Column("valid_from", sa.Date(), nullable=False),
        sa.Column("valid_to", sa.Date(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("weekday BETWEEN 0 AND 6", name="ck_class_schedules_weekday"),
        sa.CheckConstraint("end_time > start_time", name="ck_class_schedules_times"),
    )
    op.create_index("ix_class_schedules_class_id", "class_schedules", ["class_id"])
    op.create_table(
        "schedule_exceptions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "schedule_id",
            sa.Integer(),
            sa.ForeignKey("class_schedules.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("on_date", sa.Date(), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("new_date", sa.Date(), nullable=True),
        sa.Column("new_start", sa.Time(), nullable=True),
        sa.Column("new_end", sa.Time(), nullable=True),
        sa.Column("new_room", sa.String(length=50), nullable=True),
        sa.Column("note", sa.String(length=255), nullable=True),
        sa.Column(
            "created_by",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.UniqueConstraint("schedule_id", "on_date"),
    )
    op.create_index("ix_schedule_exceptions_schedule_id", "schedule_exceptions", ["schedule_id"])
    op.add_column(
        "sessions",
        sa.Column(
            "schedule_id",
            sa.Integer(),
            sa.ForeignKey("class_schedules.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column("sessions", sa.Column("occurrence_date", sa.Date(), nullable=True))
    op.add_column("sessions", sa.Column("scheduled_end", sa.DateTime(timezone=True), nullable=True))
    op.add_column("sessions", sa.Column("room", sa.String(length=50), nullable=True))
    op.create_index("ix_sessions_schedule_id", "sessions", ["schedule_id"])
    op.create_unique_constraint(
        "uq_sessions_schedule_id", "sessions", ["schedule_id", "occurrence_date"]
    )


def downgrade() -> None:
    op.drop_constraint("uq_sessions_schedule_id", "sessions", type_="unique")
    op.drop_index("ix_sessions_schedule_id", table_name="sessions")
    for col in ("room", "scheduled_end", "occurrence_date", "schedule_id"):
        op.drop_column("sessions", col)
    op.drop_index("ix_schedule_exceptions_schedule_id", table_name="schedule_exceptions")
    op.drop_table("schedule_exceptions")
    op.drop_index("ix_class_schedules_class_id", table_name="class_schedules")
    op.drop_table("class_schedules")
