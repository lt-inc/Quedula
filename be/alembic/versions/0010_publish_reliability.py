"""caption snapshot, worker lease, PULL_FROM_URL media token, can_post reason

Revision ID: 0010
Revises: 0009
Create Date: 2026-11-14
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0010"
down_revision: Union[str, None] = "0009"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("tiktok_accounts", sa.Column("can_post_reason", sa.String(512), nullable=True))

    op.add_column("schedules", sa.Column("caption", sa.String(4096), nullable=True))
    op.add_column("schedules", sa.Column("lease_expires_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("schedules", sa.Column("publish_started_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("schedules", sa.Column("init_sent_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("schedules", sa.Column("media_token", sa.String(128), nullable=True))
    op.add_column("schedules", sa.Column("media_token_expires_at", sa.DateTime(timezone=True), nullable=True))
    op.create_unique_constraint("uq_schedules_media_token", "schedules", ["media_token"])
    op.create_index("ix_schedules_status_scheduled_at", "schedules", ["status", "scheduled_at"])

    # Schedules left in "publishing" by the old fire-and-forget worker: the old
    # flow stored publish_id right after init, so those with a publish_id are
    # picked up by the status poller; those without one are unknown.
    op.execute(
        "UPDATE schedules SET init_sent_at = now() "
        "WHERE status = 'publishing' AND tiktok_publish_id IS NULL"
    )


def downgrade() -> None:
    op.drop_index("ix_schedules_status_scheduled_at", table_name="schedules")
    op.drop_constraint("uq_schedules_media_token", "schedules", type_="unique")
    for col in ("media_token_expires_at", "media_token", "init_sent_at", "publish_started_at",
                "lease_expires_at", "caption"):
        op.drop_column("schedules", col)
    op.drop_column("tiktok_accounts", "can_post_reason")
