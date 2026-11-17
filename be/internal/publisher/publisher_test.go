package publisher

import (
	"testing"
	"time"

	"github.com/lt-inc/naebalus/be/internal/model"
)

var now = time.Date(2026, 11, 14, 12, 0, 0, 0, time.UTC)

func TestRecoveryRetriesOnlyWhenInitWasNeverSent(t *testing.T) {
	if got := RecoveryAction(&model.Schedule{}); got != "retry" {
		t.Errorf("init never sent: got %q, want retry", got)
	}
	if got := RecoveryAction(&model.Schedule{InitSentAt: &now}); got != "unconfirmed" {
		t.Errorf("init sent: got %q, want unconfirmed", got)
	}
}

func TestProcessingIsNotTimedOutEarly(t *testing.T) {
	started := now.Add(-30 * time.Minute)
	s := &model.Schedule{InitSentAt: &started, PublishStartedAt: &started}
	if StatusTimedOut(s, now, 24*time.Hour) {
		t.Error("30 minutes must not be a timeout")
	}
}

func TestProcessingTimesOutAfterConfiguredWindow(t *testing.T) {
	started := now.Add(-24*time.Hour - time.Minute)
	s := &model.Schedule{InitSentAt: &started, PublishStartedAt: &started}
	if !StatusTimedOut(s, now, 24*time.Hour) {
		t.Error("24h+1m must time out")
	}
}

func TestTimeoutFallsBackToPublishStartedAndNeverFiresWithoutTimestamps(t *testing.T) {
	old := now.Add(-48 * time.Hour)
	if !StatusTimedOut(&model.Schedule{PublishStartedAt: &old}, now, 24*time.Hour) {
		t.Error("must fall back to publish_started_at")
	}
	if StatusTimedOut(&model.Schedule{}, now, 24*time.Hour) {
		t.Error("no timestamps: must not time out")
	}
}

func TestCaptionSnapshotWinsOverVideoMetadata(t *testing.T) {
	d, h := "D", "#h"
	video := &model.Video{Title: "T", Description: &d, Hashtags: &h}
	edited := "Edited #x"
	if got, err := ScheduleCaption(&model.Schedule{Caption: &edited}, video); err != nil || got != "Edited #x" {
		t.Errorf("got %q, %v", got, err)
	}
	if got, err := ScheduleCaption(&model.Schedule{}, video); err != nil || got != "T\nD\n#h" {
		t.Errorf("got %q, %v", got, err)
	}
}

func TestMediaURL(t *testing.T) {
	for _, base := range []string{"https://x.test/api/media/", "https://x.test/api/media"} {
		p := &Publisher{cfg: Config{MediaPublicBaseURL: base}}
		if got := p.MediaURL("tok"); got != "https://x.test/api/media/tok" {
			t.Errorf("base %q: got %q", base, got)
		}
	}
}
