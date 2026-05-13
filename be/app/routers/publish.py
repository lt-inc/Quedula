import asyncio
import logging
import math
import os
import secrets
import tempfile
import time
from datetime import datetime, timezone, timedelta

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models.account import TikTokAccount
from app.services.tiktok import tiktok_client, decrypt_token, encrypt_token

router = APIRouter(tags=["publish"])
logger = logging.getLogger(__name__)

ALLOWED_CONTENT_TYPES = {"video/mp4", "video/quicktime", "video/x-msvideo", "video/webm"}
CHUNK_SIZE = 10 * 1024 * 1024  # 10 MB
TIKTOK_MAX_SINGLE_CHUNK = 64 * 1024 * 1024  # 64 MB
READ_CHUNK_SIZE = 1024 * 1024  # 1 MB

_rate_limit_lock = asyncio.Lock()
_last_request_by_username: dict[str, float] = {}
_rate_limit_cleanup_counter = 0
_RATE_LIMIT_CLEANUP_EVERY = 50


class PublishByUsernameOut(BaseModel):
    tiktok_username: str
    publish_id: str | None
    status: str
    error: str | None = None


def _validate_api_key(
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
) -> None:
    if not settings.publish_api_key:
        raise HTTPException(status_code=503, detail="Publish API key is not configured")
    if not x_api_key or not secrets.compare_digest(x_api_key, settings.publish_api_key):
        raise HTTPException(status_code=401, detail="Invalid API key")


async def _enforce_rate_limit(username: str) -> None:
    global _rate_limit_cleanup_counter

    interval_sec = settings.publish_endpoint_rate_limit_sec
    # Non-positive value disables endpoint-level rate limiting.
    if interval_sec <= 0:
        return

    now = time.monotonic()
    async with _rate_limit_lock:
        _rate_limit_cleanup_counter += 1
        if _rate_limit_cleanup_counter % _RATE_LIMIT_CLEANUP_EVERY == 0:
            stale_cutoff = now - interval_sec
            stale_keys = [key for key, ts in _last_request_by_username.items() if ts < stale_cutoff]
            for key in stale_keys:
                _last_request_by_username.pop(key, None)

        last_request = _last_request_by_username.get(username)
        if last_request is not None and now - last_request < interval_sec:
            raise HTTPException(status_code=429, detail="Too many requests for this username")
        _last_request_by_username[username] = now


async def _load_account_with_valid_access_token(
    db: AsyncSession, tiktok_username: str
) -> tuple[TikTokAccount, str]:
    result = await db.execute(
        select(TikTokAccount).where(TikTokAccount.tiktok_username == tiktok_username)
    )
    account = result.scalars().first()
    if account is None:
        raise HTTPException(status_code=404, detail="TikTok account not found")

    now = datetime.now(timezone.utc)
    try:
        access_token = decrypt_token(account.access_token)
    except Exception as exc:
        logger.exception("Failed to decrypt access token for username=%s", tiktok_username)
        raise HTTPException(status_code=502, detail="Invalid account token state") from exc

    refresh_buffer_sec = settings.publish_token_refresh_buffer_sec
    if account.token_expires_at <= now + timedelta(seconds=refresh_buffer_sec):
        try:
            refresh_token = decrypt_token(account.refresh_token)
            token_data = await tiktok_client.refresh_token(refresh_token)
            new_access = token_data["access_token"]
            new_refresh = token_data.get("refresh_token", refresh_token)
            expires_in = int(token_data.get("expires_in", 86400))

            account.access_token = encrypt_token(new_access)
            account.refresh_token = encrypt_token(new_refresh)
            account.token_expires_at = now + timedelta(seconds=expires_in)
            account.updated_at = now
            await db.commit()

            access_token = new_access
            logger.info("Refreshed token for username=%s", tiktok_username)
        except HTTPException:
            raise
        except Exception as exc:
            logger.exception("Failed to refresh token for username=%s", tiktok_username)
            raise HTTPException(status_code=502, detail="Failed to refresh account token") from exc

    return account, access_token


async def _read_video_with_limit(video: UploadFile, max_video_bytes: int) -> bytes:
    buffer = bytearray()
    total = 0
    while True:
        chunk = await video.read(READ_CHUNK_SIZE)
        if not chunk:
            break
        total += len(chunk)
        if total > max_video_bytes:
            raise HTTPException(
                status_code=413,
                detail=f"Video file is too large. Max size: {settings.publish_endpoint_max_video_mb} MB",
            )
        buffer.extend(chunk)
    return bytes(buffer)


def _calculate_chunk_params(total_size: int) -> tuple[int, int]:
    if total_size <= TIKTOK_MAX_SINGLE_CHUNK:
        return total_size, 1
    chunk_size = CHUNK_SIZE
    total_chunks = (total_size + chunk_size - 1) // chunk_size
    return chunk_size, total_chunks


async def _probe_duration_sec(video_bytes: bytes) -> int | None:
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
            logger.warning("ffprobe failed in publish-by-username: %s", stderr.decode(errors="ignore").strip())
            return None
        raw = stdout.decode(errors="ignore").strip()
        if not raw:
            return None
        duration = float(raw)
        if duration <= 0:
            return None
        return int(math.ceil(duration))
    except Exception:
        logger.exception("Failed to probe duration in publish-by-username")
        return None
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


@router.post("/publish-by-username", response_model=PublishByUsernameOut)
async def publish_by_username(
    tiktok_username: str = Form(..., max_length=255),
    video: UploadFile = File(...),
    description: str = Form(..., max_length=2200),
    _: None = Depends(_validate_api_key),
    db: AsyncSession = Depends(get_db),
) -> PublishByUsernameOut:
    username = tiktok_username.strip()
    description_text = description.strip()
    if not username:
        raise HTTPException(status_code=400, detail="tiktok_username must not be empty")
    if not description_text:
        raise HTTPException(status_code=400, detail="description must not be empty")

    await _enforce_rate_limit(username)

    if video.content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported content type: {video.content_type}. Allowed: {ALLOWED_CONTENT_TYPES}",
        )

    max_video_bytes = settings.publish_endpoint_max_video_mb * 1024 * 1024
    video_bytes = await _read_video_with_limit(video, max_video_bytes)
    if not video_bytes:
        raise HTTPException(status_code=400, detail="Empty video file")

    try:
        account, access_token = await _load_account_with_valid_access_token(db, username)

        creator_info = await tiktok_client.query_creator_info(access_token)
        if creator_info.get("is_posting_limited", False):
            return PublishByUsernameOut(
                tiktok_username=account.tiktok_username,
                publish_id=None,
                status="failed",
                error="Creator cannot post at this moment — rate limited by TikTok",
            )

        total_size = len(video_bytes)
        chunk_size, total_chunks = _calculate_chunk_params(total_size)
        video_duration_sec = await _probe_duration_sec(video_bytes)
        max_duration = creator_info.get("max_video_post_duration_sec")
        if max_duration is not None:
            max_duration_sec = int(max_duration)
            if video_duration_sec is None:
                return PublishByUsernameOut(
                    tiktok_username=account.tiktok_username,
                    publish_id=None,
                    status="failed",
                    error="Video duration is unavailable, cannot validate TikTok max duration",
                )
            if video_duration_sec > max_duration_sec:
                return PublishByUsernameOut(
                    tiktok_username=account.tiktok_username,
                    publish_id=None,
                    status="failed",
                    error=(
                        "Video duration exceeds TikTok account max duration "
                        f"({video_duration_sec}s > {max_duration_sec}s)"
                    ),
                )

        privacy_options = creator_info.get("privacy_level_options", [])
        if "SELF_ONLY" in privacy_options:
            privacy_level = "SELF_ONLY"
        elif privacy_options:
            privacy_level = privacy_options[0]
            logger.info("SELF_ONLY not available for username=%s, using privacy=%s", username, privacy_level)
        else:
            privacy_level = "SELF_ONLY"
            logger.warning("No privacy options returned for username=%s, using SELF_ONLY fallback", username)

        init_data = await tiktok_client.init_publish(
            access_token=access_token,
            title=description_text,
            video_size=total_size,
            chunk_size=chunk_size,
            total_chunk_count=total_chunks,
            privacy_level=privacy_level,
            disable_comment=creator_info.get("comment_disabled", False),
            disable_duet=creator_info.get("duet_disabled", False),
            disable_stitch=creator_info.get("stitch_disabled", False),
            brand_content_toggle=False,
            brand_organic_toggle=False,
        )
        publish_id: str = init_data["publish_id"]
        upload_url: str = init_data["upload_url"]

        await tiktok_client.upload_video(upload_url, video_bytes, chunk_size=chunk_size)

        poll_interval_sec = settings.publish_poll_interval_sec
        poll_max_attempts = settings.publish_poll_max_attempts
        poll_timeout_sec = poll_interval_sec * poll_max_attempts

        for attempt in range(1, poll_max_attempts + 1):
            status_data = await tiktok_client.check_publish_status(access_token, publish_id)
            status = status_data.get("status", "")

            if status == "PUBLISH_COMPLETE":
                return PublishByUsernameOut(
                    tiktok_username=account.tiktok_username,
                    publish_id=publish_id,
                    status="published",
                    error=None,
                )
            if status in ("FAILED", "PUBLISH_FAILED"):
                reason = status_data.get("fail_reason", "unknown")
                return PublishByUsernameOut(
                    tiktok_username=account.tiktok_username,
                    publish_id=publish_id,
                    status="failed",
                    error=f"TikTok publish failed: {reason}",
                )
            if attempt < poll_max_attempts:
                await asyncio.sleep(poll_interval_sec)

        return PublishByUsernameOut(
            tiktok_username=account.tiktok_username,
            publish_id=publish_id,
            status="failed",
            error=f"Publish timed out after {poll_timeout_sec} seconds",
        )

    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Unexpected publish-by-username error for username=%s", username)
        raise HTTPException(status_code=502, detail=f"TikTok publish failed: {exc}") from exc
