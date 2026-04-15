"""add auth fields to users

Revision ID: 0002
Revises: 0001
Create Date: 2026-04-15
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0002"
down_revision: Union[str, None] = "0001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

def upgrade() -> None:
    op.add_column("users", sa.Column("password_hash", sa.String(255), nullable=True))
    op.add_column("users", sa.Column("is_active", sa.Boolean, server_default="true", nullable=False))

def downgrade() -> None:
    op.drop_column("users", "is_active")
    op.drop_column("users", "password_hash")
