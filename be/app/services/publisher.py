r"""TikTok Direct Post flow for scheduled posts.

Lifecycle of a schedule (driven by app.scheduler.worker):

    pending --claim--> publishing --init ok--> publishing (publish_id set) --poll--> published | failed
                                  \--init rejected--> failed
                                  \--init outcome unknown--> unconfirmed
    publishing w/o publish_id and expired lease:
        init never sent  -> pending (safe to retry)
        init was sent    -> unconfirmed (never re-sent automatically: it could double-post)
    publishing with publish_id, no final status within publish_status_timeout_hours -> unconfirmed
"""
import asyncio
import logging
import math
import os
import secrets
import tempfile
from datetime import datetime, timedelta, timezone

from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.account import TikTokAccount
from app.models.schedule import Schedule
from app.models.video import Video
from app.services import storage
from app.services.caption import build_caption, normalize_caption
from app.services.creator import get_valid_access_token, sync_creator_info
from app.services.post_rules import CreatorConstraints, PostSettingsError, validate_post_settings
from app.services.tiktok import (
    STATUS_COMPLETE,
    STATUS_FAILED,
    TikTokAPIError,
    tiktok_client,
)

logger = logging.getLogger(__name__)

# If creator_info keeps failing transiently, give up this long after the scheduled time.
TRANSIENT_RETRY_WINDOW = timedelta(hours=1)

UNCONFIRMED_LOST_RESPONSE = (
    "Quedula did not receive TikTok's answer for this post. It may or may not have been "
    "published - check your TikTok profile before scheduling it again."
)
UNCONFIRMED_TIMEOUT = (
    "TikTok has not confirmed this post yet. Check your TikTok profile; "
    "processing can take a while."
)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def media_url_for(token: str) -> str:
    base = settings.media_public_base_url
    if not base.endswith("/"):
        base += "/"
    return f"{base}{token}"


def schedule_caption(schedule: Schedule, video: Video) -> str:
    """Caption sent to TikTok: the snapshot confirmed by the user, or (legacy rows) built from video metadata."""
    if schedule.caption is not None:
        return normalize_caption(schedule.caption)
    return normalize_caption(build_caption(video.title, video.description, video.hashtags))


def recovery_action(schedule: Schedule) -> str:
    """What to do with a 'publishing' schedule whose lease expired and that has no publish_id."""
    return "unconfirmed" if schedule.init_sent_at is not None else "retry"


def status_timed_out(schedule: Schedule, now: datetime) -> bool:
    started = schedule.init_sent_at or schedule.publish_started_at
    if started is None:
        return False
    return now - started > timedelta(hours=settings.publish_status_timeout_hours)


async def _probe_duration(object_key: str, schedule_id) -> int | None:
    """Stream the video to a temp file and read its duration with ffprobe."""
    fd, tmp_path = tempfile.mkstemp(suffix=".video")
    os.close(fd)
    try:
        loop = asyncio.get_running_loop()
        await loop.run_in_executor(None, storage.stream_object_to_file, object_key, tmp_path)
        proc = await asyncio.create_subprocess_exec(
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1", tmp_path,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await proc.communicate()
        if proc.returncode != 0:
            logger.warning("ffprobe failed for schedule %s: %s", schedule_id, stderr.decode(errors="ignore").strip())
            return None
        raw = stdout.decode(errors="ignore").strip()
        duration = float(raw) if raw else 0.0
        return int(math.ceil(duration)) if duration > 0 else None
    except Exception:
        logger.exception("Failed to probe video duration for schedule %s", schedule_id)
        return None
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


async def _finish(
    db: AsyncSession,
    schedule: Schedule,
    video: Video | None,
    status: str,
    message: str | None = None,
) -> None:
    if status == "published":
        logger.info("Schedule %s published", schedule.id)
    else:
        logger.warning("Schedule %s -> %s: %s", schedule.id, status, message)
    schedule.status = status
    schedule.error_message = message[:4096] if message else None
    schedule.lease_expires_at = None
    schedule.media_token_expires_at = _now()  # media link no longer needed
    if status == "published":
        schedule.published_at = _now()
    if video is not None:
        video.status = status
    await db.commit()


async def start_publish(schedule_id, db_factory) -> None:
    """Send the Direct Post init request for a schedule already claimed by the worker."""
    async with db_factory() as db:
        schedule: Schedule | None = await db.get(Schedule, schedule_id)
        if schedule is None or schedule.status != "publishing" or schedule.tiktok_publish_id:
            return
        video: Video | None = await db.get(Video, schedule.video_id)
        account: TikTokAccount | None = await db.get(TikTokAccount, schedule.account_id)
        if video is None or account is None:
            await _finish(db, schedule, video, "failed", "Video or TikTok account no longer exists")
            return

        try:
            # 1. Fresh token + creator_info right before posting.
            sync = await sync_creator_info(account)
            if not sync.ok:
                if sync.transient and _now() - schedule.scheduled_at < TRANSIENT_RETRY_WINDOW:
                    # Give it back to the queue; the next tick retries.
                    schedule.status = "pending"
                    schedule.lease_expires_at = None
                    schedule.error_message = sync.error
                    if video.status == "publishing":
                        video.status = "scheduled"
                    await db.commit()
                    return
                await _finish(db, schedule, video, "failed", sync.error)
                return

            # 2. Validate settings against what TikTok allows right now.
            if video.duration_sec is None:
                video.duration_sec = await _probe_duration(video.minio_object_key, schedule.id)
            constraints = CreatorConstraints.from_creator_info(sync.info)
            disable_comment = schedule.disable_comments or constraints.comment_disabled
            disable_duet = schedule.disable_duet or constraints.duet_disabled
            disable_stitch = schedule.disable_stitch or constraints.stitch_disabled
            validate_post_settings(
                constraints,
                privacy_level=schedule.privacy_level,
                disable_comment=disable_comment,
                disable_duet=disable_duet,
                disable_stitch=disable_stitch,
                brand_content=schedule.brand_content_toggle,
                video_duration_sec=video.duration_sec,
            )
            caption = schedule_caption(schedule, video)
        except (PostSettingsError, ValueError) as exc:
            await _finish(db, schedule, video, "failed", str(exc))
            return

        # 3. Public media link that TikTok pulls the file from.
        schedule.media_token = secrets.token_urlsafe(32)
        schedule.media_token_expires_at = _now() + timedelta(hours=settings.media_url_ttl_hours)
        post_info = {
            "title": caption,
            "privacy_level": schedule.privacy_level,
            "disable_comment": disable_comment,
            "disable_duet": disable_duet,
            "disable_stitch": disable_stitch,
            "brand_content_toggle": schedule.brand_content_toggle,
            "brand_organic_toggle": schedule.brand_organic_toggle,
        }

        # 4. Record that init is about to be sent (see recovery_action), then send it.
        schedule.init_sent_at = _now()
        schedule.error_message = None
        await db.commit()

        try:
            init_data = await tiktok_client.init_publish(
                sync.access_token, post_info, media_url_for(schedule.media_token)
            )
        except TikTokAPIError as exc:
            # TikTok answered with an error: nothing was created.
            if exc.posting_blocked or exc.auth_error:
                account.can_post = False
                account.can_post_reason = exc.user_message()
            await _finish(db, schedule, video, "failed", f"{exc.user_message()} ({exc.code})")
            return
        except Exception:
            # Timeout / connection loss: TikTok may have accepted the post.
            logger.exception("init_publish outcome unknown for schedule %s", schedule.id)
            await _finish(db, schedule, video, "unconfirmed", UNCONFIRMED_LOST_RESPONSE)
            return

        publish_id = init_data.get("publish_id")
        if not publish_id:
            await _finish(db, schedule, video, "unconfirmed", UNCONFIRMED_LOST_RESPONSE)
            return
        schedule.tiktok_publish_id = publish_id
        schedule.lease_expires_at = None
        await db.commit()
        logger.info("Schedule %s sent to TikTok, publish_id=%s", schedule.id, publish_id)


async def poll_publish(schedule_id, db_factory) -> None:
    """Check TikTok status for a schedule that has a publish_id."""
    async with db_factory() as db:
        schedule: Schedule | None = await db.get(Schedule, schedule_id)
        if schedule is None or schedule.status != "publishing" or not schedule.tiktok_publish_id:
            return
        video: Video | None = await db.get(Video, schedule.video_id)
        account: TikTokAccount | None = await db.get(TikTokAccount, schedule.account_id)
        now = _now()

        if account is None:
            await _finish(db, schedule, video, "unconfirmed", UNCONFIRMED_TIMEOUT)
            return

        try:
            access_token = await get_valid_access_token(account)
            await db.commit()  # persist a refreshed token right away
            data = await tiktok_client.check_publish_status(access_token, schedule.tiktok_publish_id)
        except Exception as exc:
            logger.warning("Status check failed for schedule %s: %s", schedule.id, exc)
            if status_timed_out(schedule, now):
                await _finish(db, schedule, video, "unconfirmed", UNCONFIRMED_TIMEOUT)
            return

        status = data.get("status", "")
        if status == STATUS_COMPLETE:
            await _finish(db, schedule, video, "published")
        elif status in STATUS_FAILED:
            await _finish(db, schedule, video, "failed", f"TikTok publish failed: {data.get('fail_reason', 'unknown')}")
        elif status_timed_out(schedule, now):
            await _finish(db, schedule, video, "unconfirmed", UNCONFIRMED_TIMEOUT)
        # else: still processing (PROCESSING_DOWNLOAD / PROCESSING_UPLOAD / SEND_TO_USER_INBOX)
