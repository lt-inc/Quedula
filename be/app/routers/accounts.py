import asyncio
import logging
from datetime import datetime
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from minio.error import S3Error
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.account import TikTokAccount
from app.models.user import User
from app.services import storage
from app.services.creator import sync_creator_info
from app.auth import get_current_user

router = APIRouter(prefix="/accounts", tags=["accounts"])
logger = logging.getLogger(__name__)

_AVATAR_DOWNLOAD_TIMEOUT = 10.0


class AccountOut(BaseModel):
    id: UUID
    tiktok_username: str
    tiktok_nickname: str | None
    avatar_url: str | None  # proxied URL via /accounts/{id}/avatar, or null
    token_expires_at: datetime
    privacy_level_options: dict
    max_video_duration_sec: int | None
    comment_disabled: bool
    duet_disabled: bool
    stitch_disabled: bool
    can_post: bool
    can_post_reason: str | None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": False}


def _build_account_out(account: TikTokAccount) -> AccountOut:
    """Build AccountOut, replacing avatar_url with our proxy URL when available."""
    if account.avatar_key:
        v = int(account.updated_at.timestamp())
        proxied_avatar = f"/api/accounts/{account.id}/avatar?v={v}"
    else:
        proxied_avatar = None
    return AccountOut(
        id=account.id,
        tiktok_username=account.tiktok_username,
        tiktok_nickname=account.tiktok_nickname,
        avatar_url=proxied_avatar,
        token_expires_at=account.token_expires_at,
        privacy_level_options=account.privacy_level_options,
        max_video_duration_sec=account.max_video_duration_sec,
        comment_disabled=account.comment_disabled,
        duet_disabled=account.duet_disabled,
        stitch_disabled=account.stitch_disabled,
        can_post=account.can_post,
        can_post_reason=account.can_post_reason,
        created_at=account.created_at,
        updated_at=account.updated_at,
    )


async def _download_and_store_avatar(account: TikTokAccount) -> None:
    """Download TikTok avatar and store in MinIO. Updates account.avatar_key in place.
    Does not commit — caller must commit the session."""
    if not account.avatar_url:
        return
    try:
        async with httpx.AsyncClient(timeout=_AVATAR_DOWNLOAD_TIMEOUT, follow_redirects=True) as client:
            resp = await client.get(account.avatar_url)
            resp.raise_for_status()
            image_bytes = resp.content
            content_type = resp.headers.get("content-type", "image/jpeg").split(";")[0].strip()
    except Exception as exc:
        logger.warning("Failed to download avatar for account %s: %s", account.id, exc)
        return

    object_key = f"avatars/{account.id}.jpg"
    loop = asyncio.get_event_loop()
    try:
        await loop.run_in_executor(
            None,
            lambda: storage.upload_bytes(image_bytes, object_key, content_type),
        )
        account.avatar_key = object_key
        logger.info("Stored avatar for account %s at %s", account.id, object_key)
    except Exception as exc:
        logger.warning("Failed to upload avatar to MinIO for account %s: %s", account.id, exc)


async def _sync_account(account: TikTokAccount) -> None:
    """Refresh token + creator_info; on TikTok errors the account is marked can_post=False
    with a user-facing reason instead of raising."""
    previous_avatar = account.avatar_url
    sync = await sync_creator_info(account)
    if sync.ok and account.avatar_url and (account.avatar_url != previous_avatar or not account.avatar_key):
        await _download_and_store_avatar(account)


@router.get("", response_model=list[AccountOut])
async def list_accounts(
    fresh: bool = Query(default=False, description="Refresh creator_info from TikTok before returning"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[AccountOut]:
    result = await db.execute(
        select(TikTokAccount)
        .where(TikTokAccount.user_id == current_user.id)
        .order_by(TikTokAccount.created_at)
    )
    accounts = result.scalars().all()

    if fresh and accounts:
        # One failing account must not break the whole list (guideline point 1b:
        # show "try again later" for that creator only).
        for account in accounts:
            await _sync_account(account)
        await db.commit()
        for account in accounts:
            await db.refresh(account)

    return [_build_account_out(a) for a in accounts]


@router.delete("/{account_id}", status_code=204)
async def delete_account(
    account_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    account = await db.get(TikTokAccount, account_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if account.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")
    await db.delete(account)
    await db.commit()


@router.post("/{account_id}/refresh", response_model=AccountOut)
async def refresh_account(
    account_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AccountOut:
    """Refresh TikTok creator info and tokens."""
    account = await db.get(TikTokAccount, account_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if account.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")

    await _sync_account(account)
    await db.commit()
    await db.refresh(account)
    logger.info("Refreshed account %s (can_post=%s)", account_id, account.can_post)
    return _build_account_out(account)


@router.get("/{account_id}/avatar")
async def get_avatar(
    account_id: UUID,
    db: AsyncSession = Depends(get_db),
):
    """Public endpoint: stream account avatar from MinIO."""
    account = await db.get(TikTokAccount, account_id)
    if account is None or not account.avatar_key:
        raise HTTPException(status_code=404, detail="Avatar not found")

    loop = asyncio.get_event_loop()
    try:
        stream, content_type = await loop.run_in_executor(
            None, storage.get_object_info, account.avatar_key
        )
    except S3Error:
        raise HTTPException(status_code=404, detail="Avatar not found")

    return StreamingResponse(
        stream,
        media_type=content_type or "image/jpeg",
        headers={"Cache-Control": "public, max-age=86400"},
    )
