"""add commercial content fields to schedules

Revision ID: 0007
Revises: 0006
Create Date: 2026-04-16
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0007"
down_revision: Union[str, None] = "0006"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("schedules", sa.Column("brand_content_toggle", sa.Boolean(), nullable=False, server_default=sa.text("false")))
    op.add_column("schedules", sa.Column("brand_organic_toggle", sa.Boolean(), nullable=False, server_default=sa.text("false")))


def downgrade() -> None:
    op.drop_column("schedules", "brand_organic_toggle")
    op.drop_column("schedules", "brand_content_toggle")
