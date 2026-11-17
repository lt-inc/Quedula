package obs

import (
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus/testutil"
)

func TestStatusGroup(t *testing.T) {
	for in, want := range map[int]string{200: "2xx", 204: "2xx", 307: "3xx", 404: "4xx", 503: "5xx"} {
		if got := statusGroup(in); got != want {
			t.Errorf("statusGroup(%d) = %q, want %q", in, got, want)
		}
	}
}

func TestObserveHTTPCountsByGroupedStatus(t *testing.T) {
	m := NewMetrics()
	m.ObserveHTTP("GET", "/videos", 200, time.Millisecond)
	m.ObserveHTTP("GET", "/videos", 204, time.Millisecond)
	if got := testutil.ToFloat64(m.requests.WithLabelValues("GET", "2xx", "/videos")); got != 2 {
		t.Errorf("counter = %v, want 2", got)
	}
}
