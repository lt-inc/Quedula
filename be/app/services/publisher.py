import asyncio
import logging
import math
import os
import tempfile
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.schedule import Schedule
from app.models.video import Video
from app.models.account import TikTokAccount
from app.services.tiktok import tiktok_client, decrypt_token
from app.services import storage

logger = logging.getLogger(__name__)

CHUNK_SIZE = 10 * 1024 * 1024  # 10 MB
POLL_INTERVAL_SEC = 10
POLL_MAX_ATTEMPTS = 30  # 30 × 10s = 5 minutes


async def _probe_duration_from_bytes(video_bytes: bytes, schedule_id) -> int | None:
    """Extract duration (seconds) with ffprobe from raw bytes."""
    with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tmp:
        tmp.write(video_bytes)
        tmp_path = tmp.name
    try:
        proc = await asyncio.create_subprocess_exec(
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            tmp_path,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await proc.communicate()
        if proc.returncode != 0:
            logger.warning(
                "ffprobe failed for schedule %s: %s",
                schedule_id,
                stderr.decode(errors="ignore").strip(),
            )
            return None
        raw = stdout.decode(errors="ignore").strip()
        if not raw:
            return None
        duration = float(raw)
        if duration <= 0:
            return None
        return int(math.ceil(duration))
    except Exception:
        logger.exception("Failed to probe video duration for schedule %s", schedule_id)
        return None
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


async def publish_schedule(schedule_id, db_factory) -> None:
    """
    Full publish flow for a single schedule:
    1. Download video from MinIO
    2. TikTok init_publish → upload_url + publish_id
    3. Upload video in chunks
    4. Poll status up to 5 minutes
    5. Update schedule and video statuses in DB
    """
    async with db_factory() as db:
        # Re-fetch inside this session to avoid cross-session issues
        schedule: Schedule | None = await db.get(Schedule, schedule_id)
        if schedule is None:
            logger.error("Schedule %s not found", schedule_id)
            return

        video: Video | None = await db.get(Video, schedule.video_id)
        account: TikTokAccount | None = await db.get(TikTokAccount, schedule.account_id)

        if video is None or account is None:
            await _fail(db, schedule, video, "Video or account not found")
            return

        try:
            # 1. Download from MinIO (blocking I/O — run in executor)
            logger.info("Downloading video %s from MinIO", video.minio_object_key)
            loop = asyncio.get_event_loop()
            video_bytes: bytes = await loop.run_in_executor(
                None, storage.download_video, video.minio_object_key
            )

            # 2. Decrypt access token
            access_token = decrypt_token(account.access_token)

            # 3. Compute chunk params
            # TikTok требует chunk_size >= 5MB для всех чанков кроме последнего.
            # Проще всего: файлы < 64MB отправляем одним чанком.
            total_size = len(video_bytes)
            TIKTOK_MAX_SINGLE_CHUNK = 64 * 1024 * 1024  # 64 MB
            if total_size <= TIKTOK_MAX_SINGLE_CHUNK:
                chunk_size = total_size
                total_chunks = 1
            else:
                chunk_size = CHUNK_SIZE
                total_chunks = (total_size + chunk_size - 1) // chunk_size

            # 4. Check if creator can post (rate-limit guard)
            creator_info = await tiktok_client.query_creator_info(access_token)
            if creator_info.get("is_posting_limited", False):
                await _fail(db, schedule, video, "Creator cannot post at this moment — rate limited by TikTok")
                return

            privacy_options = creator_info.get("privacy_level_options", []) or []
            if privacy_options and schedule.privacy_level not in privacy_options:
                await _fail(
                    db,
                    schedule,
                    video,
                    "Selected privacy level is no longer available for this TikTok account",
                )
                return

            video_duration = video.duration_sec
            if video_duration is None:
                video_duration = await _probe_duration_from_bytes(video_bytes, schedule.id)
                if video_duration is not None:
                    video.duration_sec = video_duration
                    await db.commit()

            max_duration = creator_info.get("max_video_post_duration_sec")
            if max_duration is not None:
                max_duration_sec = int(max_duration)
                if video_duration is None:
                    await _fail(
                        db,
                        schedule,
                        video,
                        "Video duration is unavailable, cannot validate TikTok max duration",
                    )
                    return
                if video_duration > max_duration_sec:
                    await _fail(
                        db,
                        schedule,
                        video,
                        (
                            "Video duration exceeds TikTok account max duration "
                            f"({video_duration}s > {max_duration_sec}s)"
                        ),
                    )
                    return

            effective_disable_comment = schedule.disable_comments or creator_info.get("comment_disabled", False)
            effective_disable_duet = schedule.disable_duet or creator_info.get("duet_disabled", False)
            effective_disable_stitch = schedule.disable_stitch or creator_info.get("stitch_disabled", False)

            # 5. Init publish
            logger.info("Initializing TikTok publish for schedule %s", schedule.id)
            init_data = await tiktok_client.init_publish(
                access_token=access_token,
                title=video.title,
                video_size=total_size,
                chunk_size=chunk_size,
                total_chunk_count=total_chunks,
                privacy_level=schedule.privacy_level,
                disable_comment=effective_disable_comment,
                disable_duet=effective_disable_duet,
                disable_stitch=effective_disable_stitch,
                brand_content_toggle=schedule.brand_content_toggle,
                brand_organic_toggle=schedule.brand_organic_toggle,
            )

            publish_id: str = init_data["publish_id"]
            upload_url: str = init_data["upload_url"]

            # Persist publish_id early so we can track even if upload fails
            schedule.tiktok_publish_id = publish_id
            await db.commit()

            # 6. Upload video
            logger.info(
                "Uploading video to TikTok (publish_id=%s, size=%d, chunks=%d)",
                publish_id, total_size, total_chunks,
            )
            await tiktok_client.upload_video(upload_url, video_bytes, chunk_size=chunk_size)

            # 7. Poll status
            logger.info("Polling TikTok publish status for publish_id=%s", publish_id)
            for attempt in range(1, POLL_MAX_ATTEMPTS + 1):
                await asyncio.sleep(POLL_INTERVAL_SEC)
                status_data = await tiktok_client.check_publish_status(access_token, publish_id)
                status = status_data.get("status", "")
                logger.debug("Poll attempt %d/%d: status=%s", attempt, POLL_MAX_ATTEMPTS, status)

                if status == "PUBLISH_COMPLETE":
                    schedule.status = "published"
                    schedule.published_at = datetime.now(timezone.utc)
                    video.status = "published"
                    await db.commit()
                    logger.info("Schedule %s published successfully", schedule.id)
                    return

                if status in ("FAILED", "PUBLISH_FAILED"):
                    reason = status_data.get("fail_reason", "unknown")
                    await _fail(db, schedule, video, f"TikTok publish failed: {reason}")
                    return

            # Timed out
            await _fail(db, schedule, video, "Publish timed out after 5 minutes")

        except Exception as exc:
            logger.exception("Error publishing schedule %s", schedule_id)
            vid = locals().get("video")
            await _fail(db, schedule, vid, str(exc))


async def _fail(
    db: AsyncSession,
    schedule: Schedule,
    video: Video | None,
    message: str,
) -> None:
    logger.error("Schedule %s failed: %s", schedule.id, message)
    schedule.status = "failed"
    schedule.error_message = message[:4096]
    if video is not None:
        video.status = "failed"
    await db.commit()
