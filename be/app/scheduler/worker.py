import asyncio
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import or_, select, update

from app.config import settings
from app.database import AsyncSessionLocal
from app.models.schedule import Schedule
from app.models.video import Video
from app.services.publisher import (
    UNCONFIRMED_LOST_RESPONSE,
    poll_publish,
    recovery_action,
    start_publish,
)

logger = logging.getLogger(__name__)


async def recover_stuck(db) -> None:
    """Handle 'publishing' schedules without publish_id whose lease expired (worker crash/restart)."""
    now = datetime.now(timezone.utc)
    result = await db.execute(
        select(Schedule)
        .where(
            Schedule.status == "publishing",
            Schedule.tiktok_publish_id.is_(None),
            or_(Schedule.lease_expires_at.is_(None), Schedule.lease_expires_at < now),
        )
        .with_for_update(skip_locked=True)
    )
    for schedule in result.scalars().all():
        video = await db.get(Video, schedule.video_id)
        if recovery_action(schedule) == "retry":
            logger.warning("Schedule %s: lease expired before init, returning to queue", schedule.id)
            schedule.status = "pending"
            schedule.lease_expires_at = None
            if video is not None and video.status == "publishing":
                video.status = "scheduled"
        else:
            logger.warning("Schedule %s: init outcome unknown after restart, marking unconfirmed", schedule.id)
            schedule.status = "unconfirmed"
            schedule.error_message = UNCONFIRMED_LOST_RESPONSE
            schedule.lease_expires_at = None
            if video is not None:
                video.status = "unconfirmed"
    await db.commit()


async def claim_due(db) -> list:
    """Atomically move due pending schedules to 'publishing' with a lease."""
    now = datetime.now(timezone.utc)
    due = (
        select(Schedule.id)
        .where(Schedule.status == "pending", Schedule.scheduled_at <= now)
        .order_by(Schedule.scheduled_at)
        .limit(settings.publish_batch_size)
        .with_for_update(skip_locked=True)
        .scalar_subquery()
    )
    result = await db.execute(
        update(Schedule)
        .where(Schedule.id.in_(due), Schedule.status == "pending")
        .values(
            status="publishing",
            lease_expires_at=now + timedelta(seconds=settings.publish_claim_lease_sec),
            publish_started_at=now,
            init_sent_at=None,
        )
        .returning(Schedule.id, Schedule.video_id)
        .execution_options(synchronize_session=False)
    )
    rows = result.all()
    if rows:
        await db.execute(
            update(Video)
            .where(Video.id.in_([video_id for _, video_id in rows]))
            .values(status="publishing")
            .execution_options(synchronize_session=False)
        )
    await db.commit()
    return [schedule_id for schedule_id, _ in rows]


async def in_flight(db) -> list:
    result = await db.execute(
        select(Schedule.id).where(
            Schedule.status == "publishing",
            Schedule.tiktok_publish_id.is_not(None),
        )
    )
    return list(result.scalars().all())


async def run_tick() -> None:
    async with AsyncSessionLocal() as db:
        await recover_stuck(db)
        claimed = await claim_due(db)
        polling = await in_flight(db)

    if claimed:
        logger.info("Scheduler: publishing %d schedule(s)", len(claimed))
    for schedule_id in claimed:
        try:
            await start_publish(schedule_id, AsyncSessionLocal)
        except Exception:
            # Lease stays set; recover_stuck decides after it expires.
            logger.exception("start_publish crashed for schedule %s", schedule_id)

    for schedule_id in polling:
        try:
            await poll_publish(schedule_id, AsyncSessionLocal)
        except Exception:
            logger.exception("poll_publish crashed for schedule %s", schedule_id)


async def scheduler_loop() -> None:
    """Background loop: recover stuck jobs, publish due schedules, poll TikTok status."""
    logger.info("Scheduler started (interval=%ds)", settings.scheduler_interval_sec)
    while True:
        try:
            await run_tick()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.error("Scheduler error: %s", exc, exc_info=True)
        await asyncio.sleep(settings.scheduler_interval_sec)
