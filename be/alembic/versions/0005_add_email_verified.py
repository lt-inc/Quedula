"""add email_verified to users

Revision ID: 0005
Revises: 0004
Create Date: 2026-04-15
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0005"
down_revision: Union[str, None] = "0004"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

def upgrade() -> None:
    op.add_column("users", sa.Column("email_verified", sa.Boolean, server_default="false", nullable=False))

def downgrade() -> None:
    op.drop_column("users", "email_verified")
