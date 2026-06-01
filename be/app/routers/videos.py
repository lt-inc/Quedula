import asyncio
import logging
import math
import tempfile
import os
import uuid as uuid_lib
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, File, Form
from fastapi.responses import StreamingResponse, Response
from minio.error import S3Error
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.user import User
from app.models.video import Video
from app.services import storage
from app.auth import get_current_user

router = APIRouter(prefix="/videos", tags=["videos"])
logger = logging.getLogger(__name__)

ALLOWED_CONTENT_TYPES = {"video/mp4", "video/quicktime", "video/x-msvideo", "video/webm"}


class VideoOut(BaseModel):
    id: UUID
    title: str
    description: str | None
    hashtags: str | None
    filename: str
    minio_object_key: str
    file_size: int
    duration_sec: int | None
    thumbnail_key: str | None
    thumbnail_url: str | None
    status: str
    created_at: __import__("datetime").datetime

    model_config = {"from_attributes": False}


class VideoPatch(BaseModel):
    title: str | None = Field(default=None, max_length=150)
    description: str | None = Field(default=None, max_length=4096)
    hashtags: str | None = Field(default=None, max_length=2048)

    @field_validator("title", mode="before")
    @classmethod
    def normalize_title(cls, v: str | None):
        if v is None:
            return None
        return v.strip()

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: str | None):
        if v is None:
            return None
        if not v:
            raise ValueError("title must not be empty")
        return v

    @field_validator("description", "hashtags", mode="before")
    @classmethod
    def normalize_optional(cls, v: str | None):
        if v is None:
            return None
        if isinstance(v, str):
            trimmed = v.strip()
            return trimmed or None
        return v

    @model_validator(mode="after")
    def validate_title_update(self):
        if "title" in self.model_fields_set and self.title is None:
            raise ValueError("title must not be empty")
        return self

def _build_video_out(video: Video) -> VideoOut:
    """Build VideoOut; thumbnail_url always set so frontend triggers lazy generation."""
    return VideoOut(
        id=video.id,
        title=video.title,
        description=video.description,
        hashtags=video.hashtags,
        filename=video.filename,
        minio_object_key=video.minio_object_key,
        file_size=video.file_size,
        duration_sec=video.duration_sec,
        thumbnail_key=video.thumbnail_key,
        thumbnail_url=f"/api/videos/{video.id}/thumbnail",
        status=video.status,
        created_at=video.created_at,
    )


async def _probe_duration_sec(video_path: str, video_id: UUID) -> int | None:
    """Extract video duration with ffprobe and return rounded-up seconds."""
    proc = await asyncio.create_subprocess_exec(
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        video_path,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await proc.communicate()
    if proc.returncode != 0:
        logger.warning(
            "ffprobe failed for video %s: %s",
            video_id,
            stderr.decode(errors="ignore").strip(),
        )
        return None
    raw = stdout.decode(errors="ignore").strip()
    if not raw:
        return None
    try:
        duration = float(raw)
    except ValueError:
        logger.warning("ffprobe returned invalid duration for video %s: %r", video_id, raw)
        return None
    if duration <= 0:
        return None
    return int(math.ceil(duration))


async def _generate_thumbnail(video_path: str, video_id: UUID) -> bytes | None:
    """Run ffmpeg to extract a JPEG frame from video_path. Returns JPEG bytes or None on failure."""
    tmp_in_path = video_path
    tmp_out_path = tmp_in_path + "_thumb.jpg"
    try:
        for seek in ("-ss", "1"), ("-ss", "0"):
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-y", seek[0], seek[1], "-i", tmp_in_path,
                "-vframes", "1", "-q:v", "3", "-f", "image2", tmp_out_path,
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
            )
            await proc.wait()
            if proc.returncode == 0 and os.path.exists(tmp_out_path):
                with open(tmp_out_path, "rb") as f:
                    return f.read()
            # First attempt failed — retry with ss=0
        logger.warning("ffmpeg failed to generate thumbnail for video %s", video_id)
        return None
    finally:
        try:
            os.unlink(tmp_out_path)
        except OSError:
            pass


async def _upload_thumbnail(jpeg_bytes: bytes, video_id: UUID) -> str:
    """Upload thumbnail bytes to MinIO and return object key."""
    object_key = f"thumbnails/{video_id}.jpg"
    loop = asyncio.get_event_loop()
    await loop.run_in_executor(
        None,
        lambda: storage.upload_bytes(jpeg_bytes, object_key, "image/jpeg"),
    )
    return object_key


@router.post("/upload", response_model=VideoOut, status_code=201)
async def upload_video(
    file: UploadFile = File(...),
    title: str = Form(..., max_length=150),
    description: str | None = Form(default=None, max_length=4096),
    hashtags: str | None = Form(default=None, max_length=2048),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> VideoOut:
    if file.content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported content type: {file.content_type}. Allowed: {ALLOWED_CONTENT_TYPES}",
        )

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Empty file")

    object_key = f"videos/{current_user.id}/{uuid_lib.uuid4()}/{file.filename}"

    loop = asyncio.get_event_loop()
    await loop.run_in_executor(
        None,
        lambda: storage.upload_video(file_bytes, object_key, file.content_type or "video/mp4"),
    )

    video = Video(
        user_id=current_user.id,
        title=title,
        description=description,
        hashtags=hashtags,
        filename=file.filename or object_key.split("/")[-1],
        minio_object_key=object_key,
        file_size=len(file_bytes),
        status="uploaded",
    )
    db.add(video)
    await db.commit()
    await db.refresh(video)
    logger.info("Video uploaded: %s (%d bytes)", video.id, video.file_size)

    # Generate thumbnail (non-fatal)
    try:
        duration_sec: int | None = None
        jpeg_bytes: bytes | None = None
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as _tmp:
            _tmp.write(file_bytes)
            _tmp_path = _tmp.name
        try:
            duration_sec = await _probe_duration_sec(_tmp_path, video.id)
            jpeg_bytes = await _generate_thumbnail(_tmp_path, video.id)
        finally:
            try:
                os.unlink(_tmp_path)
            except OSError:
                pass
        if duration_sec is not None:
            await db.execute(
                update(Video)
                .where(Video.id == video.id, Video.duration_sec.is_(None))
                .values(duration_sec=duration_sec)
            )
        if jpeg_bytes:
            thumb_key = await _upload_thumbnail(jpeg_bytes, video.id)
            await db.execute(
                update(Video)
                .where(Video.id == video.id, Video.thumbnail_key.is_(None))
                .values(thumbnail_key=thumb_key)
            )
            logger.info("Thumbnail generated for video %s at %s", video.id, thumb_key)
        if duration_sec is not None or jpeg_bytes:
            await db.commit()
            await db.refresh(video)
    except Exception as exc:
        logger.warning("Thumbnail generation failed for video %s: %s", video.id, exc)

    return _build_video_out(video)


@router.get("", response_model=list[VideoOut])
async def list_videos(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[VideoOut]:
    result = await db.execute(
        select(Video)
        .where(Video.user_id == current_user.id)
        .order_by(Video.created_at.desc())
    )
    return [_build_video_out(v) for v in result.scalars().all()]


@router.patch("/{video_id}", response_model=VideoOut)
async def update_video(
    video_id: UUID,
    body: VideoPatch,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> VideoOut:
    video = await db.get(Video, video_id)
    if video is None:
        raise HTTPException(status_code=404, detail="Video not found")
    if video.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")
    if video.status in ("publishing", "published"):
        raise HTTPException(
            status_code=409,
            detail="Cannot update a video while it is publishing or published",
        )

    fields = body.model_fields_set
    if "title" in fields:
        video.title = body.title
    if "description" in fields:
        video.description = body.description
    if "hashtags" in fields:
        video.hashtags = body.hashtags

    if fields:
        await db.commit()
        await db.refresh(video)

    return _build_video_out(video)


@router.get("/{video_id}/thumbnail")
async def get_thumbnail(
    video_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Stream thumbnail from MinIO, generating lazily if missing."""
    video = await db.get(Video, video_id)
    if video is None:
        raise HTTPException(status_code=404, detail="Video not found")
    if video.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")

    if not video.thumbnail_key:
        # Lazy generation: stream video to temp file, run ffmpeg, upload
        try:
            with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as _tmp:
                _tmp_path = _tmp.name
            try:
                loop = asyncio.get_event_loop()
                await loop.run_in_executor(
                    None, storage.stream_object_to_file, video.minio_object_key, _tmp_path
                )
                jpeg_bytes = await _generate_thumbnail(_tmp_path, video.id)
            finally:
                try:
                    os.unlink(_tmp_path)
                except OSError:
                    pass
            if jpeg_bytes:
                thumb_key = await _upload_thumbnail(jpeg_bytes, video.id)
                result = await db.execute(
                    update(Video)
                    .where(Video.id == video.id, Video.thumbnail_key.is_(None))
                    .values(thumbnail_key=thumb_key)
                    .returning(Video.thumbnail_key)
                )
                await db.commit()
                # Use the key we computed regardless of whether UPDATE won the race
                video.thumbnail_key = thumb_key
                logger.info("Lazy thumbnail generated for video %s", video.id)
        except Exception as exc:
            logger.warning("Lazy thumbnail generation failed for video %s: %s", video.id, exc)

    if not video.thumbnail_key:
        raise HTTPException(status_code=404, detail="Thumbnail not available")

    loop = asyncio.get_event_loop()
    try:
        stream, content_type = await loop.run_in_executor(
            None, storage.get_object_info, video.thumbnail_key
        )
    except S3Error:
        raise HTTPException(status_code=404, detail="Thumbnail not available")

    return StreamingResponse(
        stream,
        media_type=content_type or "image/jpeg",
        headers={"Cache-Control": "private, max-age=86400"},
    )


@router.get("/{video_id}/preview")
async def stream_video_preview(
    video_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Stream video content from MinIO with Range request support."""
    video = await db.get(Video, video_id)
    if video is None:
        raise HTTPException(status_code=404, detail="Video not found")
    if video.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")

    file_size = video.file_size
    range_header = request.headers.get("range")

    if range_header:
        # Parse "bytes=start-end"
        range_spec = range_header.replace("bytes=", "")
        parts = range_spec.split("-")
        start = int(parts[0]) if parts[0] else 0
        end = int(parts[1]) if parts[1] else file_size - 1
        end = min(end, file_size - 1)
        content_length = end - start + 1

        loop = asyncio.get_event_loop()
        response = await loop.run_in_executor(
            None, storage.get_object_range, video.minio_object_key, start, content_length
        )

        return StreamingResponse(
            response,
            status_code=206,
            media_type="video/mp4",
            headers={
                "Content-Range": f"bytes {start}-{end}/{file_size}",
                "Content-Length": str(content_length),
                "Accept-Ranges": "bytes",
            },
        )
    else:
        # No range — stream entire file
        loop = asyncio.get_event_loop()
        response = await loop.run_in_executor(
            None, storage.get_object_stream, video.minio_object_key
        )

        return StreamingResponse(
            response,
            media_type="video/mp4",
            headers={
                "Content-Length": str(file_size),
                "Accept-Ranges": "bytes",
            },
        )


@router.delete("/{video_id}", status_code=204)
async def delete_video(
    video_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    video = await db.get(Video, video_id)
    if video is None:
        raise HTTPException(status_code=404, detail="Video not found")
    if video.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")

    # Delete from MinIO (non-fatal if object doesn't exist)
    loop = asyncio.get_event_loop()
    try:
        await loop.run_in_executor(None, storage.delete_object, video.minio_object_key)
    except Exception as exc:
        logger.warning("Could not delete MinIO object %s: %s", video.minio_object_key, exc)

    await db.delete(video)
    await db.commit()
    logger.info("Deleted video %s", video_id)
