from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from app.config import settings
from app.services.publisher import recovery_action, schedule_caption, status_timed_out

NOW = datetime(2026, 11, 14, 12, 0, tzinfo=timezone.utc)


def test_recovery_retries_only_when_init_was_never_sent():
    assert recovery_action(SimpleNamespace(init_sent_at=None)) == "retry"
    assert recovery_action(SimpleNamespace(init_sent_at=NOW)) == "unconfirmed"


def test_processing_is_not_timed_out_early():
    started = NOW - timedelta(minutes=30)
    s = SimpleNamespace(init_sent_at=started, publish_started_at=started)
    assert not status_timed_out(s, NOW)


def test_processing_times_out_after_configured_window():
    started = NOW - timedelta(hours=settings.publish_status_timeout_hours, minutes=1)
    s = SimpleNamespace(init_sent_at=started, publish_started_at=started)
    assert status_timed_out(s, NOW)


def test_caption_snapshot_wins_over_video_metadata():
    video = SimpleNamespace(title="T", description="D", hashtags="#h")
    assert schedule_caption(SimpleNamespace(caption="Edited #x"), video) == "Edited #x"
    assert schedule_caption(SimpleNamespace(caption=None), video) == "T\nD\n#h"
