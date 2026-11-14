import hashlib
import logging
import secrets
from datetime import datetime, timezone, timedelta
from uuid import UUID

from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse, JSONResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models.user import User
from app.models.account import TikTokAccount
from app.models.password_reset import PasswordResetToken
from app.services.email import send_password_reset_email, send_verification_email
from app.services.tiktok import tiktok_client, encrypt_token
from app.routers.accounts import _download_and_store_avatar
from app.auth import (
    hash_password, verify_password,
    create_access_token, create_refresh_token,
    decode_token, get_current_user,
)

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger(__name__)


class RegisterRequest(BaseModel):
    email: str
    password: str
    name: str | None = None

class LoginRequest(BaseModel):
    email: str
    password: str

class UserOut(BaseModel):
    id: UUID
    email: str
    name: str | None
    email_verified: bool
    created_at: datetime
    model_config = {"from_attributes": True}

class ProfileUpdateRequest(BaseModel):
    name: str | None = None
    email: str | None = None
    current_password: str | None = None  # Required when changing email

class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str

class DeleteAccountRequest(BaseModel):
    password: str

class ForgotPasswordRequest(BaseModel):
    email: str

class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str


def _set_auth_cookies(response: JSONResponse, user_id: UUID) -> None:
    response.set_cookie(key="access_token", value=create_access_token(user_id),
        httponly=True, secure=True, samesite="lax",
        max_age=settings.jwt_access_token_expire_minutes * 60, path="/")
    response.set_cookie(key="refresh_token", value=create_refresh_token(user_id),
        httponly=True, secure=True, samesite="lax",
        max_age=settings.jwt_refresh_token_expire_days * 86400, path="/")

def _clear_auth_cookies(response: JSONResponse) -> None:
    response.delete_cookie("access_token", path="/")
    response.delete_cookie("refresh_token", path="/")

def _get_fernet() -> Fernet:
    if not settings.encryption_key:
        raise RuntimeError("ENCRYPTION_KEY is not set")
    try:
        return Fernet(settings.encryption_key.encode())
    except ValueError as exc:
        raise RuntimeError(
            "ENCRYPTION_KEY is invalid: expected 32 url-safe base64-encoded bytes"
        ) from exc

def _encrypt_state(user_id: UUID) -> str:
    return _get_fernet().encrypt(str(user_id).encode()).decode()

def _decrypt_state(state: str, max_age_seconds: int = 300) -> UUID:
    try:
        decrypted = _get_fernet().decrypt(state.encode(), ttl=max_age_seconds)
        return UUID(decrypted.decode())
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e)) from e
    except (InvalidToken, ValueError) as e:
        raise HTTPException(status_code=400, detail="Invalid or expired OAuth state") from e


@router.post("/register", status_code=201)
async def register(body: RegisterRequest, db: AsyncSession = Depends(get_db)):
    if not body.email or not body.password:
        raise HTTPException(status_code=400, detail="Email and password are required")
    if len(body.password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")
    result = await db.execute(select(User).where(User.email == body.email))
    if result.scalars().first():
        raise HTTPException(status_code=409, detail="Email already registered")
    user = User(email=body.email, name=body.name, password_hash=hash_password(body.password))
    db.add(user)
    await db.commit()
    await db.refresh(user)
    logger.info("Registered user %s (%s)", user.id, user.email)

    # Send verification email
    raw_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
    verify_token = PasswordResetToken(
        user_id=user.id,
        token_hash=token_hash,
        expires_at=datetime.now(timezone.utc) + timedelta(hours=24),
    )
    db.add(verify_token)
    await db.commit()
    verify_url = f"{settings.frontend_url}/api/auth/verify-email?token={raw_token}"
    try:
        await send_verification_email(user.email, verify_url)
    except Exception:
        logger.warning("Failed to send verification email to %s", user.email)

    response = JSONResponse(content={"message": "ok", "verify": True}, status_code=201)
    _set_auth_cookies(response, user.id)
    return response


@router.post("/login")
async def login(body: LoginRequest, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(User).where(User.email == body.email))
    user = result.scalars().first()
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if not user.password_hash:
        raise HTTPException(status_code=401, detail="Account has no password set")
    if not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account is deactivated")
    logger.info("User logged in: %s (%s)", user.id, user.email)
    response = JSONResponse(content={"message": "ok"})
    _set_auth_cookies(response, user.id)
    return response


@router.post("/refresh")
async def refresh(request: Request, db: AsyncSession = Depends(get_db)):
    token = request.cookies.get("refresh_token")
    if not token:
        raise HTTPException(status_code=401, detail="No refresh token")
    payload = decode_token(token)
    if payload.get("type") != "refresh":
        raise HTTPException(status_code=401, detail="Invalid token type")
    result = await db.execute(select(User).where(User.id == payload.get("sub")))
    user = result.scalars().first()
    if user is None or not user.is_active:
        raise HTTPException(status_code=401, detail="User not found or deactivated")
    response = JSONResponse(content={"message": "ok"})
    _set_auth_cookies(response, user.id)
    return response


@router.get("/me", response_model=UserOut)
async def me(current_user: User = Depends(get_current_user)):
    return current_user


@router.post("/logout")
async def logout():
    response = JSONResponse(content={"message": "ok"})
    _clear_auth_cookies(response)
    return response


@router.patch("/profile", response_model=UserOut)
async def update_profile(
    body: ProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if body.email is not None and body.email != current_user.email:
        if not body.current_password:
            raise HTTPException(status_code=400, detail="Current password is required to change email")
        if not current_user.password_hash or not verify_password(body.current_password, current_user.password_hash):
            raise HTTPException(status_code=403, detail="Invalid password")
        result = await db.execute(select(User).where(User.email == body.email))
        if result.scalars().first():
            raise HTTPException(status_code=409, detail="Email already in use")
        current_user.email = body.email
    if body.name is not None:
        current_user.name = body.name
    await db.commit()
    await db.refresh(current_user)
    logger.info("Updated profile for user %s", current_user.id)
    return current_user


@router.post("/change-password")
async def change_password(
    body: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if len(body.new_password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")
    if not current_user.password_hash or not verify_password(body.current_password, current_user.password_hash):
        raise HTTPException(status_code=403, detail="Current password is incorrect")
    current_user.password_hash = hash_password(body.new_password)
    await db.commit()
    logger.info("Password changed for user %s", current_user.id)
    response = JSONResponse(content={"message": "ok"})
    _set_auth_cookies(response, current_user.id)
    return response


@router.delete("/account", status_code=204)
async def delete_account(
    body: DeleteAccountRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not current_user.password_hash or not verify_password(body.password, current_user.password_hash):
        raise HTTPException(status_code=403, detail="Invalid password")
    # Delete user's videos from MinIO
    from app.models.video import Video
    from app.services import storage as storage_svc
    import asyncio
    result = await db.execute(select(Video).where(Video.user_id == current_user.id))
    videos = result.scalars().all()
    loop = asyncio.get_event_loop()
    for v in videos:
        try:
            await loop.run_in_executor(None, storage_svc.delete_object, v.minio_object_key)
        except Exception as exc:
            logger.warning("Could not delete MinIO object %s: %s", v.minio_object_key, exc)
    await db.delete(current_user)
    await db.commit()
    logger.info("Deleted account %s (%s)", current_user.id, current_user.email)
    response = JSONResponse(content=None, status_code=204)
    _clear_auth_cookies(response)
    return response


@router.post("/forgot-password")
async def forgot_password(body: ForgotPasswordRequest, db: AsyncSession = Depends(get_db)):
    """Send password reset email. Always returns 200 to prevent email enumeration."""
    result = await db.execute(select(User).where(User.email == body.email))
    user = result.scalars().first()
    if user and user.is_active and user.password_hash:
        raw_token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
        reset_token = PasswordResetToken(
            user_id=user.id,
            token_hash=token_hash,
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=15),
        )
        db.add(reset_token)
        await db.commit()
        reset_url = f"{settings.frontend_url}/reset-password?token={raw_token}"
        try:
            await send_password_reset_email(user.email, reset_url)
        except Exception:
            logger.warning("Failed to send reset email to %s, but token was created", user.email)
    return JSONResponse(content={"message": "If that email is registered, a reset link has been sent."})


@router.post("/reset-password")
async def reset_password(body: ResetPasswordRequest, db: AsyncSession = Depends(get_db)):
    if len(body.new_password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")
    token_hash = hashlib.sha256(body.token.encode()).hexdigest()
    result = await db.execute(
        select(PasswordResetToken).where(
            PasswordResetToken.token_hash == token_hash,
            PasswordResetToken.used_at.is_(None),
            PasswordResetToken.expires_at > datetime.now(timezone.utc),
        )
    )
    reset_token = result.scalars().first()
    if reset_token is None:
        raise HTTPException(status_code=400, detail="Invalid or expired reset token")
    user = await db.get(User, reset_token.user_id)
    if user is None or not user.is_active:
        raise HTTPException(status_code=400, detail="Invalid or expired reset token")
    user.password_hash = hash_password(body.new_password)
    reset_token.used_at = datetime.now(timezone.utc)
    await db.commit()
    logger.info("Password reset completed for user %s", user.id)
    return JSONResponse(content={"message": "Password has been reset successfully."})


@router.get("/verify-email")
async def verify_email(token: str, db: AsyncSession = Depends(get_db)):
    """Verify user's email address using the token from the verification email."""
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    result = await db.execute(
        select(PasswordResetToken).where(
            PasswordResetToken.token_hash == token_hash,
            PasswordResetToken.used_at.is_(None),
            PasswordResetToken.expires_at > datetime.now(timezone.utc),
        )
    )
    reset_token = result.scalars().first()
    if reset_token is None:
        # Idempotency: check whether this token was already used within 24h
        # and the user is already verified (handles email prefetch scanners).
        result2 = await db.execute(
            select(PasswordResetToken).where(
                PasswordResetToken.token_hash == token_hash,
                # Only treat as a verification-token idempotency hit if the
                # token was created with a >=23h TTL (email verification uses
                # 24h; password-reset uses 15min).
                PasswordResetToken.expires_at - PasswordResetToken.created_at >= timedelta(hours=23),
            )
        )
        used_token = result2.scalars().first()
        if used_token is not None and used_token.used_at is not None:
            used_at = used_token.used_at if used_token.used_at.tzinfo else used_token.used_at.replace(tzinfo=timezone.utc)
            age = datetime.now(timezone.utc) - used_at
            if age <= timedelta(hours=24):
                user = await db.get(User, used_token.user_id)
                if user is not None and user.email_verified:
                    logger.info("Email verification re-hit on already-verified user %s", user.id)
                    return RedirectResponse(url=f"{settings.frontend_url}/dashboard?verified=true")
        return RedirectResponse(url=f"{settings.frontend_url}/verify-email?error=invalid")
    user = await db.get(User, reset_token.user_id)
    if user is None:
        return RedirectResponse(url=f"{settings.frontend_url}/verify-email?error=invalid")
    user.email_verified = True
    reset_token.used_at = datetime.now(timezone.utc)
    await db.commit()
    logger.info("Email verified for user %s (%s)", user.id, user.email)
    return RedirectResponse(url=f"{settings.frontend_url}/dashboard?verified=true")


@router.post("/resend-verification")
async def resend_verification(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Resend verification email for the current user."""
    if current_user.email_verified:
        raise HTTPException(status_code=400, detail="Email already verified")
    raw_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
    verify_token = PasswordResetToken(
        user_id=current_user.id,
        token_hash=token_hash,
        expires_at=datetime.now(timezone.utc) + timedelta(hours=24),
    )
    db.add(verify_token)
    await db.commit()
    verify_url = f"{settings.frontend_url}/api/auth/verify-email?token={raw_token}"
    try:
        await send_verification_email(current_user.email, verify_url)
    except Exception:
        logger.warning("Failed to resend verification email to %s", current_user.email)
    return JSONResponse(content={"message": "Verification email sent."})


@router.get("/tiktok")
async def tiktok_login(current_user: User = Depends(get_current_user)) -> RedirectResponse:
    try:
        state = _encrypt_state(current_user.id)
    except RuntimeError as exc:
        logger.error("TikTok OAuth state encryption unavailable: %s", exc)
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    url = tiktok_client.build_auth_url(state=state)
    return RedirectResponse(url=url)


@router.get("/tiktok/callback")
async def tiktok_callback(
    code: str, state: str | None = None,
    error: str | None = None, error_description: str | None = None,
    db: AsyncSession = Depends(get_db),
) -> RedirectResponse:
    if error:
        logger.error("TikTok OAuth error: %s — %s", error, error_description)
        return RedirectResponse(url=f"{settings.frontend_url}/dashboard?error={error}")
    if not state:
        return RedirectResponse(url=f"{settings.frontend_url}/dashboard?error=missing_state")
    try:
        user_id = _decrypt_state(state)
    except HTTPException as exc:
        if exc.status_code == 503:
            return RedirectResponse(url=f"{settings.frontend_url}/dashboard?error=server_misconfigured")
        return RedirectResponse(url=f"{settings.frontend_url}/login?error=expired_state")
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalars().first()
    if user is None:
        return RedirectResponse(url=f"{settings.frontend_url}/login?error=user_not_found")
    try:
        token_data = await tiktok_client.exchange_code(code)
        access_token = token_data["access_token"]
        refresh_token_val = token_data.get("refresh_token", "")
        expires_in = token_data.get("expires_in", 86400)
        open_id = token_data.get("open_id", "")
        token_expires_at = datetime.now(timezone.utc) + timedelta(seconds=expires_in)
        creator_info = await tiktok_client.query_creator_info(access_token)
        creator_username = creator_info.get("creator_username", open_id)
        creator_nickname = creator_info.get("creator_nickname", "")
        avatar_url = creator_info.get("creator_avatar_url", "")
        privacy_level_options = creator_info.get("privacy_level_options", [])
        max_video_duration_sec = creator_info.get("max_video_post_duration_sec")
        result = await db.execute(select(TikTokAccount).where(
            TikTokAccount.tiktok_username == creator_username,
            TikTokAccount.user_id == user.id))
        account = result.scalars().first()
        if account is None:
            account = TikTokAccount(
                user_id=user.id, tiktok_username=creator_username,
                tiktok_nickname=creator_nickname or None, avatar_url=avatar_url or None,
                access_token=encrypt_token(access_token), refresh_token=encrypt_token(refresh_token_val),
                token_expires_at=token_expires_at, privacy_level_options={"options": privacy_level_options},
                max_video_duration_sec=max_video_duration_sec,
                comment_disabled=creator_info.get("comment_disabled", False),
                duet_disabled=creator_info.get("duet_disabled", False),
                stitch_disabled=creator_info.get("stitch_disabled", False),
                can_post=True)
            db.add(account)
            await db.flush()  # populate account.id before avatar download
            await _download_and_store_avatar(account)
            logger.info("Created TikTok account for %s (user %s)", creator_username, user.id)
        else:
            account.tiktok_nickname = creator_nickname or None
            new_avatar_url = avatar_url or account.avatar_url
            if new_avatar_url and (new_avatar_url != account.avatar_url or not account.avatar_key):
                account.avatar_url = new_avatar_url
                await _download_and_store_avatar(account)
            account.access_token = encrypt_token(access_token)
            account.refresh_token = encrypt_token(refresh_token_val)
            account.token_expires_at = token_expires_at
            account.privacy_level_options = {"options": privacy_level_options}
            account.max_video_duration_sec = max_video_duration_sec
            account.comment_disabled = creator_info.get("comment_disabled", False)
            account.duet_disabled = creator_info.get("duet_disabled", False)
            account.stitch_disabled = creator_info.get("stitch_disabled", False)
            account.can_post = True
            account.can_post_reason = None
            account.updated_at = datetime.now(timezone.utc)
            logger.info("Updated TikTok account for %s (user %s)", creator_username, user.id)
        await db.commit()
    except Exception:
        logger.exception("TikTok callback failed")
        return RedirectResponse(url=f"{settings.frontend_url}/dashboard?error=callback_failed")
    return RedirectResponse(url=f"{settings.frontend_url}/dashboard?account_added=true")
