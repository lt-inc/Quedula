package api

import (
	"testing"

	"github.com/google/uuid"
)

func TestParseYouTubeState(t *testing.T) {
	id := uuid.New()
	got, v, err := parseYouTubeState(id.String() + ".abc-DEF_123")
	if err != nil || got != id || v != "abc-DEF_123" {
		t.Fatalf("got %v %q %v", got, v, err)
	}
	for _, bad := range []string{"", "nodot", id.String() + ".", "x.verifier"} {
		if _, _, err := parseYouTubeState(bad); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
}
