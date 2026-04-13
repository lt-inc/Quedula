import secrets
import logging
from datetime import datetime, timezone, timedelta

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models.user import User
from app.models.account import TikTokAccount
from app.services.tiktok import tiktok_client, encrypt_token

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger(__name__)


@router.get("/tiktok")
async def tiktok_login() -> RedirectResponse:
    """Generate TikTok OAuth URL and redirect."""
    state = secrets.token_urlsafe(32)
    url = tiktok_client.build_auth_url(state=state)
    return RedirectResponse(url=url)


@router.get("/tiktok/callback")
async def tiktok_callback(
    code: str,
    state: str | None = None,
    error: str | None = None,
    error_description: str | None = None,
    db: AsyncSession = Depends(get_db),
) -> RedirectResponse:
    """Handle TikTok OAuth callback. Exchange code for tokens, save account."""
    if error:
        logger.error("TikTok OAuth error: %s — %s", error, error_description)
        return RedirectResponse(
            url=f"{settings.frontend_url}/dashboard?error={error}"
        )

    try:
        # 1. Exchange code for tokens
        token_data = await tiktok_client.exchange_code(code)
        access_token: str = token_data["access_token"]
        refresh_token_val: str = token_data.get("refresh_token", "")
        expires_in: int = token_data.get("expires_in", 86400)
        open_id: str = token_data.get("open_id", "")

        token_expires_at = datetime.now(timezone.utc) + timedelta(seconds=expires_in)

        # 2. Query creator info
        creator_info = await tiktok_client.query_creator_info(access_token)
        creator_username: str = creator_info.get("creator_username", open_id)
        creator_nickname: str = creator_info.get("creator_nickname", "")
        avatar_url: str = creator_info.get("creator_avatar_url", "")
        privacy_level_options: list = creator_info.get("privacy_level_options", [])
        max_video_duration_sec: int | None = creator_info.get("max_video_post_duration_sec")

        # 3. Get or create single user (single-user mode)
        result = await db.execute(select(User))
        user: User | None = result.scalars().first()
        if user is None:
            user = User(email=f"{creator_username}@tiktok.local", name=creator_nickname)
            db.add(user)
            await db.flush()
            logger.info("Created new user %s", user.id)

        # 4. Upsert TikTok account (match by tiktok_username)
        result = await db.execute(
            select(TikTokAccount).where(
                TikTokAccount.tiktok_username == creator_username,
                TikTokAccount.user_id == user.id,
            )
        )
        account: TikTokAccount | None = result.scalars().first()

        if account is None:
            account = TikTokAccount(
                user_id=user.id,
                tiktok_username=creator_username,
                tiktok_nickname=creator_nickname or None,
                avatar_url=avatar_url or None,
                access_token=encrypt_token(access_token),
                refresh_token=encrypt_token(refresh_token_val),
                token_expires_at=token_expires_at,
                privacy_level_options={"options": privacy_level_options},
                max_video_duration_sec=max_video_duration_sec,
            )
            db.add(account)
            logger.info("Created TikTok account for %s", creator_username)
        else:
            account.tiktok_nickname = creator_nickname or None
            account.avatar_url = avatar_url or None
            account.access_token = encrypt_token(access_token)
            account.refresh_token = encrypt_token(refresh_token_val)
            account.token_expires_at = token_expires_at
            account.privacy_level_options = {"options": privacy_level_options}
            account.max_video_duration_sec = max_video_duration_sec
            account.updated_at = datetime.now(timezone.utc)
            logger.info("Updated TikTok account for %s", creator_username)

        await db.commit()

    except Exception as exc:
        logger.exception("TikTok callback failed")
        return RedirectResponse(
            url=f"{settings.frontend_url}/dashboard?error=callback_failed"
        )

    return RedirectResponse(
        url=f"{settings.frontend_url}/dashboard?account_added=true"
    )
