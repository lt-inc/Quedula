"""Access-token refresh and creator_info sync for connected TikTok accounts."""
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from app.config import settings
from app.models.account import TikTokAccount
from app.services.tiktok import TikTokAPIError, decrypt_token, encrypt_token, tiktok_client

logger = logging.getLogger(__name__)


async def get_valid_access_token(account: TikTokAccount) -> str:
    """Return a usable access token, refreshing it when it expires soon.

    Updates the encrypted tokens on `account` in place; the caller commits.
    """
    now = datetime.now(timezone.utc)
    buffer = timedelta(seconds=settings.token_refresh_buffer_sec)
    if account.token_expires_at > now + buffer:
        return decrypt_token(account.access_token)

    refresh_token = decrypt_token(account.refresh_token)
    token_data = await tiktok_client.refresh_token(refresh_token)
    new_access = token_data["access_token"]
    new_refresh = token_data.get("refresh_token") or refresh_token
    expires_in = int(token_data.get("expires_in", 86400))

    account.access_token = encrypt_token(new_access)
    account.refresh_token = encrypt_token(new_refresh)
    account.token_expires_at = now + timedelta(seconds=expires_in)
    account.updated_at = now
    logger.info("Refreshed TikTok access token for account %s", account.id)
    return new_access


def apply_creator_info(account: TikTokAccount, info: dict) -> None:
    """Copy creator_info fields onto the account and mark it as able to post."""
    account.tiktok_nickname = info.get("creator_nickname") or account.tiktok_nickname
    if info.get("creator_avatar_url"):
        account.avatar_url = info["creator_avatar_url"]
    account.privacy_level_options = {"options": info.get("privacy_level_options") or []}
    account.max_video_duration_sec = info.get("max_video_post_duration_sec")
    account.comment_disabled = bool(info.get("comment_disabled", False))
    account.duet_disabled = bool(info.get("duet_disabled", False))
    account.stitch_disabled = bool(info.get("stitch_disabled", False))
    # creator_info has no "can post" flag: a successful response means the creator
    # can post; inability to post is reported via error codes
    # (spam_risk_too_many_posts, spam_risk_user_banned_from_posting, reached_active_user_cap).
    account.can_post = True
    account.can_post_reason = None
    account.updated_at = datetime.now(timezone.utc)


def mark_cannot_post(account: TikTokAccount, reason: str) -> None:
    account.can_post = False
    account.can_post_reason = reason[:512]
    account.updated_at = datetime.now(timezone.utc)


@dataclass
class CreatorSync:
    access_token: str | None = None
    info: dict | None = None
    error: str | None = None  # user-facing message
    transient: bool = False  # worth retrying later (network/5xx/rate limit)

    @property
    def ok(self) -> bool:
        return self.info is not None


async def sync_creator_info(account: TikTokAccount) -> CreatorSync:
    """Refresh the token and creator_info. Never raises for TikTok/network errors.

    On failure the account is marked `can_post=False` with a user-facing reason,
    so the UI can show "try again later" instead of letting the user post.
    """
    try:
        access_token = await get_valid_access_token(account)
        info = await tiktok_client.query_creator_info(access_token)
    except TikTokAPIError as exc:
        logger.warning("creator_info failed for account %s: %s (log_id=%s)", account.id, exc, exc.log_id)
        message = exc.user_message()
        mark_cannot_post(account, message)
        return CreatorSync(error=message, transient=exc.transient)
    except Exception:
        logger.exception("creator_info failed for account %s", account.id)
        message = "Could not reach TikTok. Please try again later."
        mark_cannot_post(account, message)
        return CreatorSync(error=message, transient=True)
    apply_creator_info(account, info)
    return CreatorSync(access_token=access_token, info=info)
