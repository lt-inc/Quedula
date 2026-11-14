from datetime import datetime
from uuid import UUID

from sqlalchemy import String, DateTime, ForeignKey, Boolean, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class Schedule(Base):
    __tablename__ = "schedules"

    id: Mapped[UUID] = mapped_column(
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    video_id: Mapped[UUID] = mapped_column(
        ForeignKey("videos.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    account_id: Mapped[UUID] = mapped_column(
        ForeignKey("tiktok_accounts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    scheduled_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    privacy_level: Mapped[str] = mapped_column(
        String(64), nullable=False, default="PUBLIC_TO_EVERYONE"
    )
    disable_comments: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    disable_duet: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    disable_stitch: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    brand_content_toggle: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    brand_organic_toggle: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Exact caption the user saw and confirmed; sent to TikTok as post_info.title.
    caption: Mapped[str | None] = mapped_column(String(4096), nullable=True)
    # pending | publishing | published | failed | unconfirmed
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    # Worker lease: a "publishing" schedule whose lease expired is recovered.
    lease_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    publish_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Set right before the init request is sent; if it is set but no publish_id
    # was stored, the outcome is unknown and the post must not be re-sent.
    init_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Random token for the public PULL_FROM_URL media link.
    media_token: Mapped[str | None] = mapped_column(String(128), nullable=True, unique=True)
    media_token_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    tiktok_publish_id: Mapped[str | None] = mapped_column(String(512), nullable=True)
    error_message: Mapped[str | None] = mapped_column(String(4096), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=text("now()"),
        nullable=False,
    )
