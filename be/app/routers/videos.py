import asyncio
import logging
import uuid as uuid_lib
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, File, Form
from fastapi.responses import StreamingResponse, Response
from pydantic import BaseModel
from sqlalchemy import select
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
    status: str
    created_at: __import__("datetime").datetime

    model_config = {"from_attributes": True}


@router.post("/upload", response_model=VideoOut, status_code=201)
async def upload_video(
    file: UploadFile = File(...),
    title: str = Form(..., max_length=150),
    description: str | None = Form(default=None, max_length=4096),
    hashtags: str | None = Form(default=None, max_length=2048),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Video:
    if file.content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported content type: {file.content_type}. Allowed: {ALLOWED_CONTENT_TYPES}",
        )

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Empty file")

    object_key = f"videos/{current_user.id}/{uuid_lib.uuid4()}/{file.filename}"

    # Run blocking MinIO upload in executor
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
    return video


@router.get("", response_model=list[VideoOut])
async def list_videos(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[Video]:
    result = await db.execute(
        select(Video)
        .where(Video.user_id == current_user.id)
        .order_by(Video.created_at.desc())
    )
    return result.scalars().all()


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
