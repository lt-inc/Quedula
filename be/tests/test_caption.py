import pytest

from app.services.caption import MAX_CAPTION_UTF16, build_caption, normalize_caption, utf16_length


def test_build_caption_joins_non_empty_parts():
    assert build_caption("Title ", None, " #a #b") == "Title\n#a #b"
    assert build_caption("", "", "") == ""
    assert build_caption("T", "Desc", "#x") == "T\nDesc\n#x"


def test_utf16_length_counts_surrogate_pairs():
    assert utf16_length("abc") == 3
    assert utf16_length("😀") == 2  # one emoji = 2 UTF-16 code units, as TikTok counts


def test_normalize_caption_limits():
    assert normalize_caption("  hi  ") == "hi"
    assert normalize_caption("a" * MAX_CAPTION_UTF16) == "a" * MAX_CAPTION_UTF16
    with pytest.raises(ValueError):
        normalize_caption("a" * (MAX_CAPTION_UTF16 + 1))
    with pytest.raises(ValueError):
        normalize_caption("😀" * (MAX_CAPTION_UTF16 // 2 + 1))
