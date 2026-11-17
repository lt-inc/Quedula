package api

import (
	"testing"
	"time"
)

var now = time.Date(2026, 11, 15, 12, 0, 0, 0, time.UTC)

func TestNaiveDatetimeIsTreatedAsUTC(t *testing.T) {
	got, err := parseFlexTime("2026-11-15T12:00:00")
	if err != nil || !got.Equal(now) {
		t.Fatalf("got %v, %v; want %v", got, err, now)
	}
}

func TestParseFlexTimeFormats(t *testing.T) {
	for _, in := range []string{
		"2026-11-15T12:00:00Z", "2026-11-15T15:00:00+03:00", "2026-11-15T12:00:00.123Z",
		"2026-11-15T12:00:00.123456", "2026-11-15 12:00:00", "2026-11-15",
	} {
		if _, err := parseFlexTime(in); err != nil {
			t.Errorf("%q: %v", in, err)
		}
	}
	if _, err := parseFlexTime("tomorrow"); err == nil {
		t.Error("garbage accepted")
	}
}

func TestRescheduleToFutureIsAllowed(t *testing.T) {
	if err := ensureRescheduleInFuture(now.Add(time.Minute), now); err != nil {
		t.Fatal(err)
	}
}

func TestRescheduleToPastIsRejected(t *testing.T) {
	for _, d := range []time.Duration{0, -5 * time.Minute} {
		err := ensureRescheduleInFuture(now.Add(d), now)
		ae, ok := err.(*apiError)
		if !ok || ae.status != 422 {
			t.Errorf("delta %v: got %v, want 422", d, err)
		}
	}
}

func TestRescheduleHandlesOtherTimezones(t *testing.T) {
	moscow := time.FixedZone("MSK", 3*3600)
	// 14:00 MSK == 11:00 UTC, which is before now.
	if err := ensureRescheduleInFuture(time.Date(2026, 11, 15, 14, 0, 0, 0, moscow), now); err == nil {
		t.Fatal("expected rejection")
	}
}
