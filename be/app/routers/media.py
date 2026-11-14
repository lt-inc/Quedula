"""Public media links for TikTok PULL_FROM_URL.

TikTok downloads the video from `{MEDIA_PUBLIC_BASE_URL}{token}`. The prefix must be
verified in the TikTok developer portal and served directly (no redirects).
Each link is a random per-publication token that only works while the post is
being published and until it expires.
"""
import asyncio
import logging
import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from minio.error import S3Error
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.schedule import Schedule
from app.models.video import Video
from app.services import storage

router = APIRouter(prefix="/media", tags=["media"])
logger = logging.getLogger(__name__)

_RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")


def parse_range(header: str | None, size: int) -> tuple[int, int] | None:
    """Parse a single-range `Range` header into inclusive (start, end). None = whole file.

    Raises ValueError for unsatisfiable or unsupported ranges.
    """
    if not header:
        return None
    m = _RANGE_RE.match(header.strip())
    if not m or (not m.group(1) and not m.group(2)):
        raise ValueError("unsupported range")
    if m.group(1):
        start = int(m.group(1))
        end = int(m.group(2)) if m.group(2) else size - 1
    else:  # suffix range: last N bytes
        suffix = int(m.group(2))
        if suffix == 0:
            raise ValueError("empty suffix range")
        start = max(size - suffix, 0)
        end = size - 1
    end = min(end, size - 1)
    if start > end or start >= size:
        raise ValueError("unsatisfiable range")
    return start, end


@router.api_route("/{token}", methods=["GET", "HEAD"], include_in_schema=False)
async def get_media(token: str, request: Request, db: AsyncSession = Depends(get_db)):
    now = datetime.now(timezone.utc)
    result = await db.execute(
        select(Video.minio_object_key)
        .join(Schedule, Schedule.video_id == Video.id)
        .where(
            Schedule.media_token == token,
            Schedule.status == "publishing",
            Schedule.media_token_expires_at > now,
        )
    )
    object_key = result.scalar_one_or_none()
    if object_key is None:
        raise HTTPException(status_code=404, detail="Not found")

    loop = asyncio.get_running_loop()
    try:
        size, content_type = await loop.run_in_executor(None, storage.stat_object, object_key)
    except S3Error:
        raise HTTPException(status_code=404, detail="Not found")

    headers = {"Accept-Ranges": "bytes", "Cache-Control": "no-store"}
    try:
        byte_range = parse_range(request.headers.get("range"), size)
    except ValueError:
        return Response(status_code=416, headers={**headers, "Content-Range": f"bytes */{size}"})

    if byte_range is None:
        start, end, status_code = 0, size - 1, 200
    else:
        start, end = byte_range
        status_code = 206
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    length = end - start + 1
    headers["Content-Length"] = str(length)

    if request.method == "HEAD":
        return Response(status_code=status_code, headers=headers, media_type=content_type)

    logger.info("Serving media for TikTok pull (%d bytes, range=%s)", length, byte_range)
    return StreamingResponse(
        storage.iter_object(object_key, offset=start, length=length),
        status_code=status_code,
        headers=headers,
        media_type=content_type,
    )
