import pytest

from app.services.post_rules import CreatorConstraints, PostSettingsError, validate_post_settings

INFO = {
    "privacy_level_options": ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
    "max_video_post_duration_sec": 60,
    "comment_disabled": False,
    "duet_disabled": True,
    "stitch_disabled": False,
}


def _validate(**overrides):
    params = dict(
        privacy_level="PUBLIC_TO_EVERYONE",
        disable_comment=False,
        disable_duet=True,
        disable_stitch=False,
        brand_content=False,
        video_duration_sec=30,
    )
    params.update(overrides)
    validate_post_settings(CreatorConstraints.from_creator_info(INFO), **params)


def test_valid_settings_pass():
    _validate()


@pytest.mark.parametrize(
    "overrides, message",
    [
        ({"privacy_level": "FOLLOWER_OF_CREATOR"}, "not available"),
        ({"privacy_level": "SELF_ONLY", "brand_content": True}, "cannot be set to private"),
        ({"video_duration_sec": 61}, "exceeds"),
        ({"video_duration_sec": None}, "unavailable"),
        ({"disable_duet": False}, "Duet"),
    ],
)
def test_invalid_settings_rejected(overrides, message):
    with pytest.raises(PostSettingsError, match=message):
        _validate(**overrides)


def test_empty_privacy_options_rejected():
    with pytest.raises(PostSettingsError):
        validate_post_settings(
            CreatorConstraints(),
            privacy_level="SELF_ONLY",
            disable_comment=True,
            disable_duet=True,
            disable_stitch=True,
            brand_content=False,
            video_duration_sec=10,
        )


def test_branded_content_public_is_allowed():
    _validate(brand_content=True, privacy_level="PUBLIC_TO_EVERYONE")
