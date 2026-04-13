import asyncio
import logging
import uuid as uuid_lib
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.user import User
from app.models.video import Video
from app.services import storage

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
    status: str
    created_at: __import__("datetime").datetime

    model_config = {"from_attributes": True}


async def _get_or_create_user(db: AsyncSession) -> User:
    """Single-user mode: return the only user, or raise if none exist."""
    result = await db.execute(select(User))
    user = result.scalars().first()
    if user is None:
        raise HTTPException(
            status_code=400,
            detail="No user found. Connect a TikTok account first.",
        )
    return user


@router.post("/upload", response_model=VideoOut, status_code=201)
async def upload_video(
    file: UploadFile = File(...),
    title: str = Form(..., max_length=150),
    description: str | None = Form(default=None, max_length=4096),
    hashtags: str | None = Form(default=None, max_length=2048),
    db: AsyncSession = Depends(get_db),
) -> Video:
    if file.content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported content type: {file.content_type}. Allowed: {ALLOWED_CONTENT_TYPES}",
        )

    user = await _get_or_create_user(db)

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Empty file")

    object_key = f"videos/{uuid_lib.uuid4()}/{file.filename}"

    # Run blocking MinIO upload in executor
    loop = asyncio.get_event_loop()
    await loop.run_in_executor(
        None,
        lambda: storage.upload_video(file_bytes, object_key, file.content_type or "video/mp4"),
    )

    video = Video(
        user_id=user.id,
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
    return video


@router.get("", response_model=list[VideoOut])
async def list_videos(db: AsyncSession = Depends(get_db)) -> list[Video]:
    result = await db.execute(select(Video).order_by(Video.created_at.desc()))
    return result.scalars().all()


@router.delete("/{video_id}", status_code=204)
async def delete_video(
    video_id: UUID,
    db: AsyncSession = Depends(get_db),
) -> None:
    video = await db.get(Video, video_id)
    if video is None:
        raise HTTPException(status_code=404, detail="Video not found")

    # Delete from MinIO (non-fatal if object doesn't exist)
    loop = asyncio.get_event_loop()
    try:
        await loop.run_in_executor(None, storage.delete_object, video.minio_object_key)
    except Exception as exc:
        logger.warning("Could not delete MinIO object %s: %s", video.minio_object_key, exc)

    await db.delete(video)
    await db.commit()
    logger.info("Deleted video %s", video_id)
