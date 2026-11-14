import pytest

from app.routers.media import parse_range


def test_no_range_means_whole_file():
    assert parse_range(None, 100) is None


@pytest.mark.parametrize(
    "header, expected",
    [
        ("bytes=0-9", (0, 9)),
        ("bytes=90-", (90, 99)),
        ("bytes=-10", (90, 99)),
        ("bytes=50-500", (50, 99)),
    ],
)
def test_valid_ranges(header, expected):
    assert parse_range(header, 100) == expected


@pytest.mark.parametrize("header", ["bytes=100-", "bytes=10-5", "items=0-1", "bytes=-0", "bytes=0-1,5-6"])
def test_invalid_ranges(header):
    with pytest.raises(ValueError):
        parse_range(header, 100)
