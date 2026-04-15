"""add user_id to schedules

Revision ID: 0003
Revises: 0002
Create Date: 2026-04-15
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0003"
down_revision: Union[str, None] = "0002"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

def upgrade() -> None:
    # Add nullable first for backfill
    op.add_column("schedules", sa.Column("user_id", sa.Uuid(), nullable=True))
    # Backfill from videos table
    op.execute("""
        UPDATE schedules s
        SET user_id = v.user_id
        FROM videos v
        WHERE s.video_id = v.id
    """)
    # Make non-nullable after backfill
    op.alter_column("schedules", "user_id", nullable=False)
    op.create_index("ix_schedules_user_id", "schedules", ["user_id"])
    op.create_foreign_key("fk_schedules_user_id", "schedules", "users", ["user_id"], ["id"], ondelete="CASCADE")

def downgrade() -> None:
    op.drop_constraint("fk_schedules_user_id", "schedules", type_="foreignkey")
    op.drop_index("ix_schedules_user_id", "schedules")
    op.drop_column("schedules", "user_id")
