package youtube

import (
	"errors"
	"net/url"
	"testing"
)

func TestParseRange(t *testing.T) {
	cases := map[string]int64{"": 0, "bytes=0-8388607": 8388608, "bytes=0-0": 1}
	for in, want := range cases {
		got, err := ParseRange(in)
		if err != nil || got != want {
			t.Errorf("%q: got %d, %v; want %d", in, got, err, want)
		}
	}
	for _, bad := range []string{"0-5", "bytes=abc", "bytes=0-x"} {
		if _, err := ParseRange(bad); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
}

func TestParseUploadResponse(t *testing.T) {
	r, err := ParseUploadResponse(308, "bytes=0-99", nil)
	if err != nil || r.Done || r.Offset != 100 {
		t.Fatalf("308: %+v %v", r, err)
	}
	r, err = ParseUploadResponse(308, "", nil)
	if err != nil || r.Offset != 0 {
		t.Fatalf("308 no range: %+v %v", r, err)
	}
	r, err = ParseUploadResponse(200, "", []byte(`{"id":"abc","status":{"privacyStatus":"private"}}`))
	if err != nil || !r.Done || r.VideoID != "abc" || r.Privacy != "private" {
		t.Fatalf("200: %+v %v", r, err)
	}
	if _, err = ParseUploadResponse(200, "", []byte(`{}`)); err == nil {
		t.Error("200 without id accepted")
	}
	if _, err = ParseUploadResponse(404, "", nil); !errors.Is(err, ErrSessionGone) {
		t.Errorf("404: %v", err)
	}
	_, err = ParseUploadResponse(503, "", []byte(`{"error":{"message":"x","errors":[{"reason":"backendError"}]}}`))
	if api, ok := AsAPIError(err); !ok || !api.Transient() || api.Reason != "backendError" {
		t.Errorf("503: %v", err)
	}
}

func TestPKCEAndAuthURL(t *testing.T) {
	// RFC 7636 appendix B vector.
	if got := Challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"); got != "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM" {
		t.Errorf("challenge = %s", got)
	}
	v, err := NewVerifier()
	if err != nil || len(v) < 43 {
		t.Fatalf("verifier %q %v", v, err)
	}
	c := NewClient("id", "secret", "https://x/cb")
	u, _ := url.Parse(c.BuildAuthURL("st", v))
	q := u.Query()
	if q.Get("scope") != "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload" || q.Get("access_type") != "offline" || q.Get("prompt") != "consent" ||
		q.Get("code_challenge_method") != "S256" || q.Get("code_challenge") != Challenge(v) || q.Get("state") != "st" {
		t.Errorf("bad auth url: %s", u)
	}
}
