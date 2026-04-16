import logging
from datetime import datetime, timezone, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.account import TikTokAccount
from app.models.user import User
from app.services.tiktok import tiktok_client, decrypt_token, encrypt_token
from app.auth import get_current_user

router = APIRouter(prefix="/accounts", tags=["accounts"])
logger = logging.getLogger(__name__)


class AccountOut(BaseModel):
    id: UUID
    tiktok_username: str
    tiktok_nickname: str | None
    avatar_url: str | None
    token_expires_at: datetime
    privacy_level_options: dict
    max_video_duration_sec: int | None
    comment_disabled: bool
    duet_disabled: bool
    stitch_disabled: bool
    can_post: bool
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


@router.get("", response_model=list[AccountOut])
async def list_accounts(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[TikTokAccount]:
    result = await db.execute(
        select(TikTokAccount)
        .where(TikTokAccount.user_id == current_user.id)
        .order_by(TikTokAccount.created_at)
    )
    return result.scalars().all()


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
) -> TikTokAccount:
    """Refresh TikTok creator info and tokens."""
    account = await db.get(TikTokAccount, account_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if account.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Forbidden")

    try:
        # Refresh token
        old_refresh = decrypt_token(account.refresh_token)
        token_data = await tiktok_client.refresh_token(old_refresh)
        new_access = token_data["access_token"]
        new_refresh = token_data.get("refresh_token", old_refresh)
        expires_in = token_data.get("expires_in", 86400)

        # Re-fetch creator info
        creator_info = await tiktok_client.query_creator_info(new_access)

        account.access_token = encrypt_token(new_access)
        account.refresh_token = encrypt_token(new_refresh)
        account.token_expires_at = datetime.now(timezone.utc) + timedelta(seconds=expires_in)
        account.tiktok_nickname = creator_info.get("creator_nickname") or account.tiktok_nickname
        account.avatar_url = creator_info.get("creator_avatar_url") or account.avatar_url
        account.privacy_level_options = {
            "options": creator_info.get("privacy_level_options", [])
        }
        account.max_video_duration_sec = creator_info.get("max_video_post_duration_sec")
        account.comment_disabled = creator_info.get("comment_disabled", False)
        account.duet_disabled = creator_info.get("duet_disabled", False)
        account.stitch_disabled = creator_info.get("stitch_disabled", False)
        account.can_post = not creator_info.get("is_posting_limited", False)
        account.updated_at = datetime.now(timezone.utc)

        await db.commit()
        await db.refresh(account)
        logger.info("Refreshed account %s", account_id)
        return account

    except Exception as exc:
        logger.exception("Failed to refresh account %s", account_id)
        raise HTTPException(status_code=502, detail=f"TikTok refresh failed: {exc}") from exc
