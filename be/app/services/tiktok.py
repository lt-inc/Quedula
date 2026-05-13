import logging
from datetime import datetime, timezone, timedelta

import httpx
from cryptography.fernet import Fernet

from app.config import settings

logger = logging.getLogger(__name__)

TIKTOK_TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/"
TIKTOK_CREATOR_INFO_URL = "https://open.tiktokapis.com/v2/post/publish/creator_info/query/"
TIKTOK_PUBLISH_INIT_URL = "https://open.tiktokapis.com/v2/post/publish/video/init/"
TIKTOK_PUBLISH_STATUS_URL = "https://open.tiktokapis.com/v2/post/publish/status/fetch/"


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
            logger.debug("exchange_code response: %s", data)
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
                raise ValueError(f"TikTok token refresh error: {data.get('error_description', data['error'])}")
            return data

    # ------------------------------------------------------------------
    # Creator info
    # ------------------------------------------------------------------

    async def query_creator_info(self, access_token: str) -> dict:
        """Query creator info — required before publishing to get allowed privacy levels."""
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                TIKTOK_CREATOR_INFO_URL,
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Content-Type": "application/json; charset=UTF-8",
                },
            )
            resp.raise_for_status()
            data = resp.json()
            logger.debug("query_creator_info response: %s", data)
            if data.get("error", {}).get("code", "ok") != "ok":
                raise ValueError(f"TikTok creator info error: {data['error']}")
            return data.get("data", {})

    # ------------------------------------------------------------------
    # Video publishing
    # ------------------------------------------------------------------

    async def init_publish(
        self,
        access_token: str,
        title: str,
        video_size: int,
        chunk_size: int,
        total_chunk_count: int,
        privacy_level: str = "PUBLIC_TO_EVERYONE",
        disable_comment: bool = False,
        disable_duet: bool = False,
        disable_stitch: bool = False,
        brand_content_toggle: bool = False,
        brand_organic_toggle: bool = False,
    ) -> dict:
        """Initialize a video upload and get the upload URL + publish_id."""
        payload = {
            "post_info": {
                "title": title,
                "privacy_level": privacy_level,
                "disable_comment": disable_comment,
                "disable_duet": disable_duet,
                "disable_stitch": disable_stitch,
                "brand_content_toggle": brand_content_toggle,
                "brand_organic_toggle": brand_organic_toggle,
            },
            "source_info": {
                "source": "FILE_UPLOAD",
                "video_size": video_size,
                "chunk_size": chunk_size,
                "total_chunk_count": total_chunk_count,
            },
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
            if not resp.is_success:
                logger.error("TikTok init_publish error %s: %s", resp.status_code, resp.text)
            resp.raise_for_status()
            data = resp.json()
            logger.info("init_publish response: %s", data)
            if data.get("error", {}).get("code", "ok") != "ok":
                raise ValueError(f"TikTok init publish error: {data['error']}")
            return data.get("data", {})

    async def upload_video(
        self,
        upload_url: str,
        video_bytes: bytes,
        chunk_size: int = 10 * 1024 * 1024,
    ) -> None:
        """Upload video file in chunks to the TikTok upload URL."""
        total_size = len(video_bytes)
        total_chunks = (total_size + chunk_size - 1) // chunk_size

        async with httpx.AsyncClient(timeout=300) as client:
            for chunk_index in range(total_chunks):
                start = chunk_index * chunk_size
                end = min(start + chunk_size, total_size)
                chunk_data = video_bytes[start:end]
                content_range = f"bytes {start}-{end - 1}/{total_size}"

                logger.info(
                    "Uploading chunk %d/%d (%s)",
                    chunk_index + 1,
                    total_chunks,
                    content_range,
                )
                resp = await client.put(
                    upload_url,
                    content=chunk_data,
                    headers={
                        "Content-Range": content_range,
                        "Content-Type": "video/mp4",
                        "Content-Length": str(len(chunk_data)),
                    },
                )
                resp.raise_for_status()

    async def check_publish_status(self, access_token: str, publish_id: str) -> dict:
        """Poll publish status for a given publish_id."""
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                TIKTOK_PUBLISH_STATUS_URL,
                json={"publish_id": publish_id},
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Content-Type": "application/json; charset=UTF-8",
                },
            )
            resp.raise_for_status()
            data = resp.json()
            if data.get("error", {}).get("code", "ok") != "ok":
                raise ValueError(f"TikTok status check error: {data['error']}")
            return data.get("data", {})


# Singleton
tiktok_client = TikTokClient()
