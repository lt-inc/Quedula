"""add interaction restriction fields to tiktok_accounts

Revision ID: 0006
Revises: 0005
Create Date: 2026-04-16
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0006"
down_revision: Union[str, None] = "0005"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("tiktok_accounts", sa.Column("comment_disabled", sa.Boolean(), nullable=False, server_default=sa.text("false")))
    op.add_column("tiktok_accounts", sa.Column("duet_disabled", sa.Boolean(), nullable=False, server_default=sa.text("false")))
    op.add_column("tiktok_accounts", sa.Column("stitch_disabled", sa.Boolean(), nullable=False, server_default=sa.text("false")))


def downgrade() -> None:
    op.drop_column("tiktok_accounts", "stitch_disabled")
    op.drop_column("tiktok_accounts", "duet_disabled")
    op.drop_column("tiktok_accounts", "comment_disabled")
