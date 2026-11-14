"""Validation of post settings against the creator's current TikTok constraints.

Used when a schedule is created/edited and again right before publishing.
"""
from dataclasses import dataclass, field

from app.models.account import TikTokAccount


class PostSettingsError(ValueError):
    pass


@dataclass
class CreatorConstraints:
    privacy_options: list[str] = field(default_factory=list)
    max_duration_sec: int | None = None
    comment_disabled: bool = False
    duet_disabled: bool = False
    stitch_disabled: bool = False

    @classmethod
    def from_creator_info(cls, info: dict) -> "CreatorConstraints":
        max_duration = info.get("max_video_post_duration_sec")
        return cls(
            privacy_options=list(info.get("privacy_level_options") or []),
            max_duration_sec=int(max_duration) if max_duration is not None else None,
            comment_disabled=bool(info.get("comment_disabled", False)),
            duet_disabled=bool(info.get("duet_disabled", False)),
            stitch_disabled=bool(info.get("stitch_disabled", False)),
        )

    @classmethod
    def from_account(cls, account: TikTokAccount) -> "CreatorConstraints":
        options = []
        if isinstance(account.privacy_level_options, dict):
            options = list(account.privacy_level_options.get("options") or [])
        return cls(
            privacy_options=options,
            max_duration_sec=account.max_video_duration_sec,
            comment_disabled=account.comment_disabled,
            duet_disabled=account.duet_disabled,
            stitch_disabled=account.stitch_disabled,
        )


def validate_post_settings(
    c: CreatorConstraints,
    *,
    privacy_level: str,
    disable_comment: bool,
    disable_duet: bool,
    disable_stitch: bool,
    brand_content: bool,
    video_duration_sec: int | None,
) -> None:
    """Raise PostSettingsError with a user-facing message if settings are not allowed."""
    if not c.privacy_options:
        raise PostSettingsError("TikTok did not return privacy options for this account. Please try again later.")
    if privacy_level not in c.privacy_options:
        raise PostSettingsError("Selected privacy level is not available for this TikTok account.")
    if brand_content and privacy_level == "SELF_ONLY":
        raise PostSettingsError("Branded content visibility cannot be set to private.")
    if c.max_duration_sec is not None:
        if video_duration_sec is None:
            raise PostSettingsError("Video duration is unavailable. Re-upload the video and try again.")
        if video_duration_sec > c.max_duration_sec:
            raise PostSettingsError(
                f"Video duration ({video_duration_sec}s) exceeds this account's maximum "
                f"allowed duration ({c.max_duration_sec}s)."
            )
    if c.comment_disabled and not disable_comment:
        raise PostSettingsError("Comments are turned off in this creator's TikTok settings.")
    if c.duet_disabled and not disable_duet:
        raise PostSettingsError("Duet is turned off in this creator's TikTok settings.")
    if c.stitch_disabled and not disable_stitch:
        raise PostSettingsError("Stitch is turned off in this creator's TikTok settings.")
