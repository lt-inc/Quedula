import logging

import httpx
from cryptography.fernet import Fernet

from app.config import settings

logger = logging.getLogger(__name__)

TIKTOK_TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/"
TIKTOK_CREATOR_INFO_URL = "https://open.tiktokapis.com/v2/post/publish/creator_info/query/"
TIKTOK_PUBLISH_INIT_URL = "https://open.tiktokapis.com/v2/post/publish/video/init/"
TIKTOK_PUBLISH_STATUS_URL = "https://open.tiktokapis.com/v2/post/publish/status/fetch/"

# creator_info / init error codes meaning "this creator cannot post right now".
# https://developers.tiktok.com/doc/content-posting-api-reference-query-creator-info
POSTING_BLOCKED_CODES = {
    "spam_risk_too_many_posts": "This TikTok account has reached its daily posting limit. Please try again later.",
    "spam_risk_user_banned_from_posting": "This TikTok account is currently banned from posting.",
    "reached_active_user_cap": "Posting to TikTok is temporarily unavailable. Please try again later.",
}
AUTH_ERROR_CODES = {"access_token_invalid", "scope_not_authorized"}

# Publish status values that mean TikTok is still working on the post.
STATUS_IN_PROGRESS = {"PROCESSING_UPLOAD", "PROCESSING_DOWNLOAD", "SEND_TO_USER_INBOX"}
STATUS_COMPLETE = "PUBLISH_COMPLETE"
STATUS_FAILED = {"FAILED", "PUBLISH_FAILED"}


class TikTokAPIError(Exception):
    """Error returned by the TikTok API (error.code != "ok" or non-2xx response)."""

    def __init__(self, code: str, message: str = "", http_status: int | None = None, log_id: str | None = None):
        self.code = code or "unknown_error"
        self.message = message
        self.http_status = http_status
        self.log_id = log_id
        super().__init__(f"{self.code}: {message}" if message else self.code)

    @property
    def posting_blocked(self) -> bool:
        return self.code in POSTING_BLOCKED_CODES

    @property
    def auth_error(self) -> bool:
        return self.code in AUTH_ERROR_CODES

    @property
    def transient(self) -> bool:
        return self.code == "rate_limit_exceeded" or (self.http_status is not None and self.http_status >= 500)

    def user_message(self) -> str:
        if self.posting_blocked:
            return POSTING_BLOCKED_CODES[self.code]
        if self.auth_error:
            return "TikTok authorization expired. Please reconnect this account."
        if self.transient:
            return "TikTok is temporarily unavailable. Please try again later."
        return f"TikTok error: {self.code}"


def _get_fernet() -> Fernet:
    if not settings.encryption_key:
        raise RuntimeError("ENCRYPTION_KEY is not set")
    try:
        return Fernet(settings.encryption_key.encode())
    except ValueError as exc:
        raise RuntimeError(
            "ENCRYPTION_KEY is invalid: expected 32 url-safe base64-encoded bytes"
        ) from exc


def encrypt_token(token: str) -> str:
    return _get_fernet().encrypt(token.encode()).decode()


def decrypt_token(token: str) -> str:
    return _get_fernet().decrypt(token.encode()).decode()


def parse_api_response(resp: httpx.Response) -> dict:
    """Return `data` from a TikTok v2 response or raise TikTokAPIError.

    TikTok puts the real reason into the JSON `error` object even for 4xx/5xx,
    so the body is inspected before the HTTP status.
    """
    try:
        body = resp.json()
    except ValueError:
        body = {}
    error = body.get("error") or {}
    code = error.get("code", "ok" if resp.is_success else "")
    if resp.is_success and code == "ok":
        return body.get("data") or {}
    raise TikTokAPIError(
        code=code or f"http_{resp.status_code}",
        message=error.get("message", "") or resp.text[:500],
        http_status=resp.status_code,
        log_id=error.get("log_id") or body.get("log_id"),
    )


class TikTokClient:
    def __init__(self) -> None:
        self._client_key = settings.tiktok_client_key
        self._client_secret = settings.tiktok_client_secret
        self._redirect_uri = settings.tiktok_redirect_uri

    # ------------------------------------------------------------------
    # OAuth
    # ------------------------------------------------------------------

    def build_auth_url(self, state: str) -> str:
        params = (
            f"client_key={self._client_key}"
            f"&scope=video.publish,user.info.basic"
            f"&response_type=code"
            f"&redirect_uri={self._redirect_uri}"
            f"&state={state}"
            # Always show TikTok's consent screen (scopes + account), even for an
            # already-authorized session, so the user sees what they grant and can
            # pick another TikTok account.
            f"&disable_auto_auth=1"
        )
        return f"https://www.tiktok.com/v2/auth/authorize/?{params}"

    async def exchange_code(self, code: str) -> dict:
        """Exchange authorization code for access/refresh tokens."""
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                TIKTOK_TOKEN_URL,
                data={
                    "client_key": self._client_key,
                    "client_secret": self._client_secret,
                    "code": code,
                    "grant_type": "authorization_code",
                    "redirect_uri": self._redirect_uri,
                },
                headers={"Content-Type": "application/x-www-form-urlencoded"},
            )
            resp.raise_for_status()
            data = resp.json()
            if data.get("error"):
                raise ValueError(f"TikTok token exchange error: {data.get('error_description', data['error'])}")
            return data

    async def refresh_token(self, refresh_token: str) -> dict:
        """Refresh an expired access token."""
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                TIKTOK_TOKEN_URL,
                data={
                    "client_key": self._client_key,
                    "client_secret": self._client_secret,
                    "grant_type": "refresh_token",
                    "refresh_token": refresh_token,
                },
                headers={"Content-Type": "application/x-www-form-urlencoded"},
            )
            resp.raise_for_status()
            data = resp.json()
            if data.get("error"):
                raise TikTokAPIError(
                    code="access_token_invalid",
                    message=f"refresh failed: {data.get('error_description', data['error'])}",
                    http_status=resp.status_code,
                )
            return data

    # ------------------------------------------------------------------
    # Creator info
    # ------------------------------------------------------------------

    async def query_creator_info(self, access_token: str) -> dict:
        """Query creator info — required before rendering the post page and before publishing."""
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                TIKTOK_CREATOR_INFO_URL,
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Content-Type": "application/json; charset=UTF-8",
                },
            )
        return parse_api_response(resp)

    # ------------------------------------------------------------------
    # Video publishing (Direct Post, PULL_FROM_URL)
    # ------------------------------------------------------------------

    async def init_publish(self, access_token: str, post_info: dict, video_url: str) -> dict:
        """Initialize a Direct Post. TikTok downloads the file from `video_url`,
        which must live under a URL prefix verified in the TikTok developer portal."""
        payload = {
            "post_info": post_info,
            "source_info": {"source": "PULL_FROM_URL", "video_url": video_url},
        }
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                TIKTOK_PUBLISH_INIT_URL,
                json=payload,
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Content-Type": "application/json; charset=UTF-8",
                },
            )
        data = parse_api_response(resp)
        logger.info("init_publish ok: publish_id=%s", data.get("publish_id"))
        return data

    async def check_publish_status(self, access_token: str, publish_id: str) -> dict:
        """Fetch publish status for a given publish_id."""
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                TIKTOK_PUBLISH_STATUS_URL,
                json={"publish_id": publish_id},
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Content-Type": "application/json; charset=UTF-8",
                },
            )
        return parse_api_response(resp)


# Singleton
tiktok_client = TikTokClient()
