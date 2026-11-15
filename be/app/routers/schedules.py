import logging
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.schedule import Schedule
from app.models.video import Video
from app.models.account import TikTokAccount
from app.models.user import User
from app.auth import get_current_user
from app.services.caption import normalize_caption
from app.services.creator import sync_creator_info
from app.services.post_rules import CreatorConstraints, PostSettingsError, validate_post_settings

router = APIRouter(prefix="/schedules", tags=["schedules"])
logger = logging.getLogger(__name__)

VALID_PRIVACY_LEVELS = {
    "PUBLIC_TO_EVERYONE",
    "MUTUAL_FOLLOW_FRIENDS",
    "FOLLOWER_OF_CREATOR",
    "SELF_ONLY",
}


class ScheduleCreate(BaseModel):
    video_id: UUID
    account_id: UUID
    scheduled_at: datetime
    # Exact text shown to the user and sent to TikTok as the post caption.
    caption: str
    privacy_level: str
    disable_comments: bool = True
    disable_duet: bool = True
    disable_stitch: bool = True
    brand_content_toggle: bool = False
    brand_organic_toggle: bool = False

    @field_validator("privacy_level")
    @classmethod
    def validate_privacy(cls, v: str) -> str:
        if v not in VALID_PRIVACY_LEVELS:
            raise ValueError(f"Invalid privacy_level: {v}")
        return v

    @field_validator("caption")
    @classmethod
    def validate_caption(cls, v: str) -> str:
        return normalize_caption(v)

    @model_validator(mode="after")
    def validate_branded_content_privacy(self):
        if self.brand_content_toggle and self.privacy_level == "SELF_ONLY":
            raise ValueError("Branded content visibility cannot be set to private.")
        return self


class SchedulePatch(BaseModel):
    scheduled_at: datetime | None = None
    caption: str | None = None
    privacy_level: str | None = None
    disable_comments: bool | None = None
    disable_duet: bool | None = None
    disable_stitch: bool | None = None
    brand_content_toggle: bool | None = None
    brand_organic_toggle: bool | None = None

    @field_validator("privacy_level")
    @classmethod
    def validate_privacy(cls, v: str | None) -> str | None:
        if v is not None and v not in VALID_PRIVACY_LEVELS:
            raise ValueError(f"Invalid privacy_level: {v}")
        return v

    @field_validator("caption")
    @classmethod
    def validate_caption(cls, v: str | None) -> str | None:
        return normalize_caption(v) if v is not None else None


class ScheduleOut(BaseModel):
    id: UUID
    video_id: UUID
    account_id: UUID
    video_title: str
    account_username: str
    scheduled_at: datetime
    caption: str | None
    privacy_level: str
    disable_comments: bool
    disable_duet: bool
    disable_stitch: bool
    brand_content_toggle: bool
    brand_organic_toggle: bool
    status: str
    tiktok_publish_id: str | None
    error_message: str | None
    published_at: datetime | None
    created_at: datetime

    model_config = {"from_attributes": True}


def schedule_to_out(
    schedule: Schedule,
    video_title: str,
    account_username: str,
) -> ScheduleOut:
    return ScheduleOut(
        id=schedule.id,
        video_id=schedule.video_id,
        account_id=schedule.account_id,
        video_title=video_title,
        account_username=account_username,
        scheduled_at=schedule.scheduled_at,
        caption=schedule.caption,
        privacy_level=schedule.privacy_level,
        disable_comments=schedule.disable_comments,
        disable_duet=schedule.disable_duet,
        disable_stitch=schedule.disable_stitch,
        brand_content_toggle=schedule.brand_content_toggle,
        brand_organic_toggle=schedule.brand_organic_toggle,
        status=schedule.status,
        tiktok_publish_id=schedule.tiktok_publish_id,
        error_message=schedule.error_message,
        published_at=schedule.published_at,
        created_at=schedule.created_at,
    )


async def load_schedule_out(schedule_id: UUID, db: AsyncSession) -> ScheduleOut | None:
    result = await db.execute(
        select(Schedule, Video.title, TikTokAccount.tiktok_username)
        .join(Video, Schedule.video_id == Video.id)
        .join(TikTokAccount, Schedule.account_id == TikTokAccount.id)
        .where(Schedule.id == schedule_id)
    )
    row = result.one_or_none()
    if row is None:
        return None
    schedule, video_title, account_username = row
    return schedule_to_out(schedule, video_title, account_username)


class ScheduleStatusOut(BaseModel):
    id: UUID
    status: str
    tiktok_publish_id: str | None
    error_message: str | None
    published_at: datetime | None


async def _check_creator_now(account: TikTokAccount, db: AsyncSession) -> CreatorConstraints:
    """Re-query creator_info at the moment the user confirms the post."""
    sync = await sync_creator_info(account)
    await db.commit()  # persist refreshed token / can_post state either way
    if not sync.ok:
        raise HTTPException(status_code=422, detail=sync.error or "This creator cannot post right now. Try again later.")
    return CreatorConstraints.from_creator_info(sync.info)


def as_utc(value: datetime) -> datetime:
    """Treat naive datetimes from clients as UTC."""
    return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)


def ensure_reschedule_in_future(new_time: datetime, now: datetime | None = None) -> None:
    """A pending post can only be moved to a moment that has not passed yet."""
    now = now or datetime.now(timezone.utc)
    if as_utc(new_time) <= now:
        raise HTTPException(status_code=422, detail="Choose a publish time in the future.")


def _validate(constraints: CreatorConstraints, schedule_like, video: Video) -> None:
    try:
        validate_post_settings(
            constraints,
            privacy_level=schedule_like.privacy_level,
            disable_comment=schedule_like.disable_comments,
            disable_duet=schedule_like.disable_duet,
            disable_stitch=schedule_like.disable_stitch,
            brand_content=schedule_like.brand_content_toggle,
            video_duration_sec=video.duration_sec,
        )
    except PostSettingsError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("", response_model=ScheduleOut, status_code=201)
async def create_schedule(
    body: ScheduleCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ScheduleOut:
    video = await db.get(Video, body.video_id)
    if video is None:
        raise HTTPException(status_code=404, detail="Video not found")
    if video.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")
    if video.status in ("publishing", "published"):
        raise HTTPException(status_code=409, detail=f"Video is already in status '{video.status}'")

    account = await db.get(TikTokAccount, body.account_id)
    if account is None:
        raise HTTPException(status_code=404, detail="TikTok account not found")
    if account.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")

    constraints = await _check_creator_now(account, db)
    _validate(constraints, body, video)

    schedule = Schedule(
        user_id=current_user.id,
        video_id=body.video_id,
        account_id=body.account_id,
        scheduled_at=body.scheduled_at,
        caption=body.caption,
        privacy_level=body.privacy_level,
        disable_comments=body.disable_comments,
        disable_duet=body.disable_duet,
        disable_stitch=body.disable_stitch,
        brand_content_toggle=body.brand_content_toggle,
        brand_organic_toggle=body.brand_organic_toggle,
    )
    db.add(schedule)
    video.status = "scheduled"

    await db.commit()
    await db.refresh(schedule)
    logger.info("Created schedule %s for video %s", schedule.id, schedule.video_id)
    enriched = await load_schedule_out(schedule.id, db)
    if enriched is None:
        raise HTTPException(status_code=500, detail="Failed to load created schedule")
    return enriched


@router.get("", response_model=list[ScheduleOut])
async def list_schedules(
    start: datetime | None = Query(None, description="Only schedules at or after this time (ISO 8601)"),
    end: datetime | None = Query(None, description="Only schedules before this time (ISO 8601)"),
    account_id: UUID | None = Query(None, description="Only schedules for this TikTok account"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ScheduleOut]:
    if start is not None and end is not None and as_utc(end) <= as_utc(start):
        raise HTTPException(status_code=422, detail="'end' must be after 'start'")
    query = (
        select(Schedule, Video.title, TikTokAccount.tiktok_username)
        .join(Video, Schedule.video_id == Video.id)
        .join(TikTokAccount, Schedule.account_id == TikTokAccount.id)
        .where(Schedule.user_id == current_user.id)
    )
    if start is not None:
        query = query.where(Schedule.scheduled_at >= as_utc(start))
    if end is not None:
        query = query.where(Schedule.scheduled_at < as_utc(end))
    if account_id is not None:
        query = query.where(Schedule.account_id == account_id)
    result = await db.execute(query.order_by(Schedule.scheduled_at))
    return [
        schedule_to_out(schedule, video_title, account_username)
        for schedule, video_title, account_username in result.all()
    ]


@router.patch("/{schedule_id}", response_model=ScheduleOut)
async def update_schedule(
    schedule_id: UUID,
    body: SchedulePatch,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ScheduleOut:
    schedule = await db.get(Schedule, schedule_id)
    if schedule is None:
        raise HTTPException(status_code=404, detail="Schedule not found")
    if schedule.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")
    video = await db.get(Video, schedule.video_id)
    account = await db.get(TikTokAccount, schedule.account_id)
    if video is None or video.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")
    if account is None or account.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")
    if schedule.status != "pending":
        raise HTTPException(status_code=409, detail=f"Cannot modify schedule in status '{schedule.status}'")
    if body.scheduled_at is not None and as_utc(body.scheduled_at) != as_utc(schedule.scheduled_at):
        ensure_reschedule_in_future(body.scheduled_at)

    fields = (
        "scheduled_at", "caption", "privacy_level", "disable_comments", "disable_duet",
        "disable_stitch", "brand_content_toggle", "brand_organic_toggle",
    )
    updated = SimpleNamespace(**{
        name: getattr(body, name) if getattr(body, name) is not None else getattr(schedule, name)
        for name in fields
    })
    if updated.brand_content_toggle and updated.privacy_level == "SELF_ONLY":
        raise HTTPException(status_code=422, detail="Branded content visibility cannot be set to private.")

    # Validate before touching the row: _check_creator_now commits the session.
    constraints = await _check_creator_now(account, db)
    _validate(constraints, updated, video)

    for name in fields:
        setattr(schedule, name, getattr(updated, name))
    await db.commit()
    await db.refresh(schedule)
    enriched = await load_schedule_out(schedule.id, db)
    if enriched is None:
        raise HTTPException(status_code=500, detail="Failed to load updated schedule")
    return enriched


@router.delete("/{schedule_id}", status_code=204)
async def cancel_schedule(
    schedule_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    schedule = await db.get(Schedule, schedule_id)
    if schedule is None:
        raise HTTPException(status_code=404, detail="Schedule not found")
    if schedule.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")
    video = await db.get(Video, schedule.video_id)
    if video is None or video.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")
    if schedule.status in ("publishing", "published"):
        raise HTTPException(status_code=409, detail=f"Cannot cancel schedule in status '{schedule.status}'")

    if video.status == "scheduled":
        video.status = "uploaded"

    await db.delete(schedule)
    await db.commit()
    logger.info("Cancelled schedule %s", schedule_id)


@router.get("/{schedule_id}/status", response_model=ScheduleStatusOut)
async def get_schedule_status(
    schedule_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Schedule:
    schedule = await db.get(Schedule, schedule_id)
    if schedule is None:
        raise HTTPException(status_code=404, detail="Schedule not found")
    if schedule.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")
    video = await db.get(Video, schedule.video_id)
    if video is None or video.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")
    return schedule
