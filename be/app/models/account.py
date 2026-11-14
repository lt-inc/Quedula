from datetime import datetime
from uuid import UUID

from sqlalchemy import Boolean, String, DateTime, ForeignKey, Integer, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class TikTokAccount(Base):
    __tablename__ = "tiktok_accounts"

    id: Mapped[UUID] = mapped_column(
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    tiktok_username: Mapped[str] = mapped_column(String(255), nullable=False)
    tiktok_nickname: Mapped[str | None] = mapped_column(String(255), nullable=True)
    avatar_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    avatar_key: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    # Stored encrypted via Fernet
    access_token: Mapped[str] = mapped_column(String(4096), nullable=False)
    refresh_token: Mapped[str] = mapped_column(String(4096), nullable=False)
    token_expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    privacy_level_options: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    max_video_duration_sec: Mapped[int | None] = mapped_column(Integer, nullable=True)
    comment_disabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    duet_disabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    stitch_disabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    can_post: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # User-facing reason when the last creator_info check said the creator cannot post.
    can_post_reason: Mapped[str | None] = mapped_column(String(512), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=text("now()"),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=text("now()"),
        onupdate=datetime.utcnow,
        nullable=False,
    )
