import asyncio
import logging
from datetime import datetime, timezone

from sqlalchemy import select, update

from app.config import settings
from app.database import AsyncSessionLocal
from app.models.schedule import Schedule
from app.services.publisher import publish_schedule

logger = logging.getLogger(__name__)


async def get_pending_schedules(db) -> list[Schedule]:
    """Return schedules that are due and still pending."""
    now = datetime.now(timezone.utc)
    result = await db.execute(
        select(Schedule).where(
            Schedule.status == "pending",
            Schedule.scheduled_at <= now,
        )
    )
    return result.scalars().all()


async def scheduler_loop() -> None:
    """Background loop that picks up due schedules and publishes them."""
    logger.info(
        "Scheduler started (interval=%ds)", settings.scheduler_interval_sec
    )
    while True:
        try:
            async with AsyncSessionLocal() as db:
                pending = await get_pending_schedules(db)
                if pending:
                    logger.info("Scheduler: found %d pending schedule(s)", len(pending))

                for schedule in pending:
                    # Mark as publishing immediately to prevent double-publishing
                    await db.execute(
                        update(Schedule)
                        .where(Schedule.id == schedule.id, Schedule.status == "pending")
                        .values(status="publishing")
                    )
                    await db.commit()

                    # Fire and forget — each publish runs in its own session
                    asyncio.create_task(
                        publish_schedule(schedule.id, AsyncSessionLocal),
                        name=f"publish-{schedule.id}",
                    )

        except Exception as exc:
            logger.error("Scheduler error: %s", exc, exc_info=True)

        await asyncio.sleep(settings.scheduler_interval_sec)
