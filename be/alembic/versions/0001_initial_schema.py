"""initial schema

Revision ID: 0001
Revises:
Create Date: 2026-04-13 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID, JSONB

revision: str = "0001"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column(
            "id",
            UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("email", sa.String(255), nullable=False),
        sa.Column("name", sa.String(255), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.UniqueConstraint("email", name="uq_users_email"),
    )

    op.create_table(
        "tiktok_accounts",
        sa.Column(
            "id",
            UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("user_id", UUID(as_uuid=True), nullable=False),
        sa.Column("tiktok_username", sa.String(255), nullable=False),
        sa.Column("tiktok_nickname", sa.String(255), nullable=True),
        sa.Column("avatar_url", sa.String(2048), nullable=True),
        sa.Column("access_token", sa.String(4096), nullable=False),
        sa.Column("refresh_token", sa.String(4096), nullable=False),
        sa.Column("token_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("privacy_level_options", JSONB, nullable=False, server_default=sa.text("'{}'")),
        sa.Column("max_video_duration_sec", sa.Integer, nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
    )
    op.create_index("ix_tiktok_accounts_user_id", "tiktok_accounts", ["user_id"])

    op.create_table(
        "videos",
        sa.Column(
            "id",
            UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("user_id", UUID(as_uuid=True), nullable=False),
        sa.Column("title", sa.String(150), nullable=False),
        sa.Column("description", sa.String(4096), nullable=True),
        sa.Column("hashtags", sa.String(2048), nullable=True),
        sa.Column("filename", sa.String(512), nullable=False),
        sa.Column("minio_object_key", sa.String(1024), nullable=False),
        sa.Column("file_size", sa.BigInteger, nullable=False),
        sa.Column("duration_sec", sa.Integer, nullable=True),
        sa.Column("thumbnail_key", sa.String(1024), nullable=True),
        sa.Column("status", sa.String(32), nullable=False, server_default="uploaded"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
    )
    op.create_index("ix_videos_user_id", "videos", ["user_id"])

    op.create_table(
        "schedules",
        sa.Column(
            "id",
            UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("video_id", UUID(as_uuid=True), nullable=False),
        sa.Column("account_id", UUID(as_uuid=True), nullable=False),
        sa.Column("scheduled_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "privacy_level",
            sa.String(64),
            nullable=False,
            server_default="PUBLIC_TO_EVERYONE",
        ),
        sa.Column("disable_comments", sa.Boolean, nullable=False, server_default="false"),
        sa.Column("disable_duet", sa.Boolean, nullable=False, server_default="false"),
        sa.Column("disable_stitch", sa.Boolean, nullable=False, server_default="false"),
        sa.Column("status", sa.String(32), nullable=False, server_default="pending"),
        sa.Column("tiktok_publish_id", sa.String(512), nullable=True),
        sa.Column("error_message", sa.String(4096), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["video_id"], ["videos.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["account_id"], ["tiktok_accounts.id"], ondelete="CASCADE"
        ),
    )
    op.create_index("ix_schedules_video_id", "schedules", ["video_id"])
    op.create_index("ix_schedules_account_id", "schedules", ["account_id"])


def downgrade() -> None:
    op.drop_table("schedules")
    op.drop_table("videos")
    op.drop_table("tiktok_accounts")
    op.drop_table("users")
