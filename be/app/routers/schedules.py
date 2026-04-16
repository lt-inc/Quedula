import logging
from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.schedule import Schedule
from app.models.video import Video
from app.models.account import TikTokAccount
from app.models.user import User
from app.auth import get_current_user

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
    privacy_level: str = "PUBLIC_TO_EVERYONE"
    disable_comments: bool = False
    disable_duet: bool = False
    disable_stitch: bool = False
    brand_content_toggle: bool = False
    brand_organic_toggle: bool = False

    @field_validator("privacy_level")
    @classmethod
    def validate_privacy(cls, v: str) -> str:
        if v not in VALID_PRIVACY_LEVELS:
            raise ValueError(f"Invalid privacy_level: {v}")
        return v

    @model_validator(mode="after")
    def validate_branded_content_privacy(self):
        if self.brand_content_toggle and self.privacy_level == "SELF_ONLY":
            raise ValueError("Branded content cannot be set to private (SELF_ONLY)")
        return self


class SchedulePatch(BaseModel):
    scheduled_at: datetime | None = None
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


class ScheduleOut(BaseModel):
    id: UUID
    video_id: UUID
    account_id: UUID
    scheduled_at: datetime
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


class ScheduleStatusOut(BaseModel):
    id: UUID
    status: str
    tiktok_publish_id: str | None
    error_message: str | None
    published_at: datetime | None


@router.post("", response_model=ScheduleOut, status_code=201)
async def create_schedule(
    body: ScheduleCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Schedule:
    # Validate video exists and belongs to user
    video = await db.get(Video, body.video_id)
    if video is None:
        raise HTTPException(status_code=404, detail="Video not found")
    if video.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")
    if video.status in ("publishing", "published"):
        raise HTTPException(
            status_code=409,
            detail=f"Video is already in status '{video.status}'",
        )

    # Validate account exists and belongs to user
    account = await db.get(TikTokAccount, body.account_id)
    if account is None:
        raise HTTPException(status_code=404, detail="TikTok account not found")
    if account.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")

    schedule = Schedule(
        user_id=current_user.id,
        video_id=body.video_id,
        account_id=body.account_id,
        scheduled_at=body.scheduled_at,
        privacy_level=body.privacy_level,
        disable_comments=body.disable_comments,
        disable_duet=body.disable_duet,
        disable_stitch=body.disable_stitch,
        brand_content_toggle=body.brand_content_toggle,
        brand_organic_toggle=body.brand_organic_toggle,
    )
    db.add(schedule)

    # Mark video as scheduled
    video.status = "scheduled"

    await db.commit()
    await db.refresh(schedule)
    logger.info("Created schedule %s for video %s", schedule.id, schedule.video_id)
    return schedule


@router.get("", response_model=list[ScheduleOut])
async def list_schedules(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[Schedule]:
    result = await db.execute(
        select(Schedule)
        .where(Schedule.user_id == current_user.id)
        .order_by(Schedule.scheduled_at)
    )
    return result.scalars().all()


@router.patch("/{schedule_id}", response_model=ScheduleOut)
async def update_schedule(
    schedule_id: UUID,
    body: SchedulePatch,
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
    if schedule.status not in ("pending",):
        raise HTTPException(
            status_code=409,
            detail=f"Cannot modify schedule in status '{schedule.status}'",
        )

    if body.scheduled_at is not None:
        schedule.scheduled_at = body.scheduled_at
    if body.privacy_level is not None:
        schedule.privacy_level = body.privacy_level
    if body.disable_comments is not None:
        schedule.disable_comments = body.disable_comments
    if body.disable_duet is not None:
        schedule.disable_duet = body.disable_duet
    if body.disable_stitch is not None:
        schedule.disable_stitch = body.disable_stitch
    if body.brand_content_toggle is not None:
        schedule.brand_content_toggle = body.brand_content_toggle
    if body.brand_organic_toggle is not None:
        schedule.brand_organic_toggle = body.brand_organic_toggle

    effective_brand_content = (
        body.brand_content_toggle
        if body.brand_content_toggle is not None
        else schedule.brand_content_toggle
    )
    effective_privacy = (
        body.privacy_level
        if body.privacy_level is not None
        else schedule.privacy_level
    )
    if effective_brand_content and effective_privacy == "SELF_ONLY":
        raise HTTPException(
            status_code=422,
            detail="Branded content cannot be set to private (SELF_ONLY)",
        )

    await db.commit()
    await db.refresh(schedule)
    return schedule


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
        raise HTTPException(
            status_code=409,
            detail=f"Cannot cancel schedule in status '{schedule.status}'",
        )

    # Reset video status to uploaded if this was the only pending schedule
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
