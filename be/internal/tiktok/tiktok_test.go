package tiktok

import (
	"strings"
	"testing"
)

func TestParseOKReturnsData(t *testing.T) {
	data, err := ParseAPIResponse(200, []byte(`{"data":{"a":1},"error":{"code":"ok"}}`))
	if err != nil || string(data) != `{"a":1}` {
		t.Fatalf("got %s, %v", data, err)
	}
}

func TestParseOKWithoutErrorObjectOrData(t *testing.T) {
	data, err := ParseAPIResponse(200, []byte(`{}`))
	if err != nil || string(data) != "{}" {
		t.Fatalf("got %s, %v", data, err)
	}
}

func TestPostingBlockedCodesOn200(t *testing.T) {
	for _, code := range []string{"spam_risk_too_many_posts", "spam_risk_user_banned_from_posting", "reached_active_user_cap"} {
		_, err := ParseAPIResponse(200, []byte(`{"data":{},"error":{"code":"`+code+`","message":"m"}}`))
		e, ok := AsAPIError(err)
		if !ok || !e.PostingBlocked() {
			t.Fatalf("%s: expected posting-blocked APIError, got %v", code, err)
		}
		msg := strings.ToLower(e.UserMessage())
		if !strings.Contains(msg, "try again") && !strings.Contains(msg, "banned") {
			t.Errorf("%s: unexpected user message %q", code, e.UserMessage())
		}
	}
}

func TestErrorCodeReadFrom4xxBody(t *testing.T) {
	_, err := ParseAPIResponse(403, []byte(`{"error":{"code":"url_ownership_unverified","message":"x"}}`))
	e, _ := AsAPIError(err)
	if e == nil || e.Code != "url_ownership_unverified" || e.HTTPStatus != 403 {
		t.Fatalf("got %+v", e)
	}
}

func TestAuthAndTransientClassification(t *testing.T) {
	auth := &APIError{Code: "access_token_invalid", HTTPStatus: 401}
	if !auth.AuthError() || auth.Transient() {
		t.Error("access_token_invalid must be auth, not transient")
	}
	if !(&APIError{Code: "rate_limit_exceeded", HTTPStatus: 429}).Transient() {
		t.Error("rate limit must be transient")
	}
	if !(&APIError{Code: "", HTTPStatus: 503}).Transient() {
		t.Error("5xx must be transient")
	}
}

func TestNonJSON5xx(t *testing.T) {
	_, err := ParseAPIResponse(502, []byte("bad gateway"))
	e, _ := AsAPIError(err)
	if e == nil || e.Code != "http_502" || !e.Transient() {
		t.Fatalf("got %+v", e)
	}
}

func TestAuthURLAlwaysShowsConsentScreen(t *testing.T) {
	c := NewClient("key", "secret", "https://example.com/cb")
	u := c.BuildAuthURL("s")
	if !strings.HasPrefix(u, "https://www.tiktok.com/v2/auth/authorize/?") {
		t.Fatalf("bad prefix: %s", u)
	}
	for _, want := range []string{"disable_auto_auth=1", "scope=video.publish,user.info.basic", "client_key=key", "state=s"} {
		if !strings.Contains(u, want) {
			t.Errorf("auth URL missing %q: %s", want, u)
		}
	}
}
