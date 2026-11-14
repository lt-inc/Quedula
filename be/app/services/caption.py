"""TikTok post caption: one text that the user sees, edits and that is sent as post_info.title."""

# TikTok limit for post_info.title, counted in UTF-16 code units.
MAX_CAPTION_UTF16 = 2200


def utf16_length(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


def build_caption(title: str | None, description: str | None, hashtags: str | None) -> str:
    """Default caption from video metadata. Must stay in sync with buildCaption() in fe/src/lib/caption.ts."""
    parts = [p.strip() for p in (title, description, hashtags) if p and p.strip()]
    return "\n".join(parts)


def normalize_caption(caption: str) -> str:
    caption = caption.strip()
    if utf16_length(caption) > MAX_CAPTION_UTF16:
        raise ValueError(f"Caption is too long: maximum is {MAX_CAPTION_UTF16} characters")
    return caption
