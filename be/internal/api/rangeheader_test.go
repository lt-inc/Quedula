package api

import "testing"

func TestNoRangeMeansWholeFile(t *testing.T) {
	_, _, ok, err := parseRange("", 100)
	if ok || err != nil {
		t.Fatalf("ok=%v err=%v", ok, err)
	}
}

func TestValidRanges(t *testing.T) {
	cases := []struct {
		header     string
		start, end int64
	}{
		{"bytes=0-9", 0, 9},
		{"bytes=90-", 90, 99},
		{"bytes=-10", 90, 99},
		{"bytes=50-500", 50, 99},
		{"bytes=-500", 0, 99},
	}
	for _, c := range cases {
		s, e, ok, err := parseRange(c.header, 100)
		if err != nil || !ok || s != c.start || e != c.end {
			t.Errorf("%q: got %d-%d ok=%v err=%v; want %d-%d", c.header, s, e, ok, err, c.start, c.end)
		}
	}
}

func TestInvalidRanges(t *testing.T) {
	for _, h := range []string{"bytes=100-", "bytes=10-5", "items=0-1", "bytes=-0", "bytes=0-1,5-6", "bytes=-", "bytes=99999999999999999999-"} {
		if _, _, _, err := parseRange(h, 100); err == nil {
			t.Errorf("%q: expected error", h)
		}
	}
}
