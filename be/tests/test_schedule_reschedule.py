from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from app.routers.schedules import as_utc, ensure_reschedule_in_future

NOW = datetime(2026, 11, 15, 12, 0, tzinfo=timezone.utc)


def test_naive_datetime_is_treated_as_utc():
    assert as_utc(datetime(2026, 11, 15, 12, 0)) == NOW


def test_reschedule_to_future_is_allowed():
    ensure_reschedule_in_future(NOW + timedelta(minutes=1), now=NOW)


@pytest.mark.parametrize("delta", [timedelta(0), timedelta(minutes=-5)])
def test_reschedule_to_past_is_rejected(delta):
    with pytest.raises(HTTPException) as exc:
        ensure_reschedule_in_future(NOW + delta, now=NOW)
    assert exc.value.status_code == 422


def test_reschedule_handles_other_timezones():
    moscow = timezone(timedelta(hours=3))
    # 14:00 MSK == 11:00 UTC, which is before NOW.
    with pytest.raises(HTTPException):
        ensure_reschedule_in_future(datetime(2026, 11, 15, 14, 0, tzinfo=moscow), now=NOW)
