// Package tiktok is a client for the TikTok OAuth and Content Posting APIs.
package tiktok

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	tokenURL         = "https://open.tiktokapis.com/v2/oauth/token/"
	creatorInfoURL   = "https://open.tiktokapis.com/v2/post/publish/creator_info/query/"
	publishInitURL   = "https://open.tiktokapis.com/v2/post/publish/video/init/"
	publishStatusURL = "https://open.tiktokapis.com/v2/post/publish/status/fetch/"
	authorizeURL     = "https://www.tiktok.com/v2/auth/authorize/"
)

// Creator_info / init error codes meaning "this creator cannot post right now".
// https://developers.tiktok.com/doc/content-posting-api-reference-query-creator-info
var postingBlocked = map[string]string{
	"spam_risk_too_many_posts":           "This TikTok account has reached its daily posting limit. Please try again later.",
	"spam_risk_user_banned_from_posting": "This TikTok account is currently banned from posting.",
	"reached_active_user_cap":            "Posting to TikTok is temporarily unavailable. Please try again later.",
}

var authErrorCodes = map[string]bool{"access_token_invalid": true, "scope_not_authorized": true}

// Publish status values.
const (
	StatusComplete = "PUBLISH_COMPLETE"
)

// IsFailedStatus reports whether TikTok finished processing with a failure.
func IsFailedStatus(s string) bool { return s == "FAILED" || s == "PUBLISH_FAILED" }

// APIError is an error returned by the TikTok API (error.code != "ok" or non-2xx).
type APIError struct {
	Code       string
	Message    string
	HTTPStatus int // 0 when unknown
	LogID      string
}

func (e *APIError) Error() string {
	if e.Message != "" {
		return e.Code + ": " + e.Message
	}
	return e.Code
}

func (e *APIError) PostingBlocked() bool { _, ok := postingBlocked[e.Code]; return ok }
func (e *APIError) AuthError() bool      { return authErrorCodes[e.Code] }
func (e *APIError) Transient() bool {
	return e.Code == "rate_limit_exceeded" || e.HTTPStatus >= 500
}

// UserMessage is safe to show to the end user.
func (e *APIError) UserMessage() string {
	switch {
	case e.PostingBlocked():
		return postingBlocked[e.Code]
	case e.AuthError():
		return "TikTok authorization expired. Please reconnect this account."
	case e.Transient():
		return "TikTok is temporarily unavailable. Please try again later."
	}
	return "TikTok error: " + e.Code
}

// AsAPIError unwraps an *APIError from err.
func AsAPIError(err error) (*APIError, bool) {
	var e *APIError
	if errors.As(err, &e) {
		return e, true
	}
	return nil, false
}

type apiEnvelope struct {
	Data  json.RawMessage `json:"data"`
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
		LogID   string `json:"log_id"`
	} `json:"error"`
	LogID string `json:"log_id"`
}

// ParseAPIResponse returns `data` from a TikTok v2 response or an *APIError.
//
// TikTok puts the real reason into the JSON `error` object even for 4xx/5xx, so the
// body is inspected before the HTTP status.
func ParseAPIResponse(status int, body []byte) (json.RawMessage, error) {
	success := status >= 200 && status < 300
	var env apiEnvelope
	_ = json.Unmarshal(body, &env) // non-JSON bodies leave env empty
	code := env.Error.Code
	if code == "" && success {
		code = "ok"
	}
	if success && code == "ok" {
		if len(env.Data) == 0 || string(env.Data) == "null" {
			return json.RawMessage("{}"), nil
		}
		return env.Data, nil
	}
	msg := env.Error.Message
	if msg == "" {
		msg = truncate(string(body), 500)
	}
	if code == "" {
		code = fmt.Sprintf("http_%d", status)
	}
	logID := env.Error.LogID
	if logID == "" {
		logID = env.LogID
	}
	return nil, &APIError{Code: code, Message: msg, HTTPStatus: status, LogID: logID}
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}

// TokenResponse is the OAuth token endpoint payload.
type TokenResponse struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresIn    int    `json:"expires_in"`
	OpenID       string `json:"open_id"`
	Error        string `json:"error"`
	ErrorDesc    string `json:"error_description"`
}

// CreatorInfo is the creator_info/query payload.
type CreatorInfo struct {
	Username            string   `json:"creator_username"`
	Nickname            string   `json:"creator_nickname"`
	AvatarURL           string   `json:"creator_avatar_url"`
	PrivacyLevelOptions []string `json:"privacy_level_options"`
	MaxVideoDurationSec *int     `json:"max_video_post_duration_sec"`
	CommentDisabled     bool     `json:"comment_disabled"`
	DuetDisabled        bool     `json:"duet_disabled"`
	StitchDisabled      bool     `json:"stitch_disabled"`
}

// PostInfo is the post_info object of a Direct Post init request.
type PostInfo struct {
	Title              string `json:"title"`
	PrivacyLevel       string `json:"privacy_level"`
	DisableComment     bool   `json:"disable_comment"`
	DisableDuet        bool   `json:"disable_duet"`
	DisableStitch      bool   `json:"disable_stitch"`
	BrandContentToggle bool   `json:"brand_content_toggle"`
	BrandOrganicToggle bool   `json:"brand_organic_toggle"`
}

// PublishStatus is the status/fetch payload.
type PublishStatus struct {
	Status     string `json:"status"`
	FailReason string `json:"fail_reason"`
}

type Client struct {
	clientKey, clientSecret, redirectURI string
	http                                 *http.Client
}

func NewClient(clientKey, clientSecret, redirectURI string) *Client {
	return &Client{
		clientKey: clientKey, clientSecret: clientSecret, redirectURI: redirectURI,
		http: &http.Client{Timeout: 30 * time.Second},
	}
}

// BuildAuthURL returns the TikTok consent URL.
func (c *Client) BuildAuthURL(state string) string {
	// Always show TikTok's consent screen (scopes + account), even for an
	// already-authorized session, so the user sees what they grant and can pick
	// another TikTok account (disable_auto_auth=1).
	return authorizeURL + "?" +
		"client_key=" + c.clientKey +
		"&scope=video.publish,user.info.basic" +
		"&response_type=code" +
		"&redirect_uri=" + c.redirectURI +
		"&state=" + state +
		"&disable_auto_auth=1"
}

func (c *Client) postForm(ctx context.Context, form url.Values) (int, []byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, tokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	return c.do(req)
}

func (c *Client) postJSON(ctx context.Context, endpoint, accessToken string, payload any) (int, []byte, error) {
	var body io.Reader
	if payload != nil {
		b, err := json.Marshal(payload)
		if err != nil {
			return 0, nil, err
		}
		body = strings.NewReader(string(b))
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, body)
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Content-Type", "application/json; charset=UTF-8")
	return c.do(req)
}

func (c *Client) do(req *http.Request) (int, []byte, error) {
	resp, err := c.http.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	return resp.StatusCode, b, err
}

// ExchangeCode trades an authorization code for access/refresh tokens.
func (c *Client) ExchangeCode(ctx context.Context, code string) (*TokenResponse, error) {
	status, body, err := c.postForm(ctx, url.Values{
		"client_key": {c.clientKey}, "client_secret": {c.clientSecret}, "code": {code},
		"grant_type": {"authorization_code"}, "redirect_uri": {c.redirectURI},
	})
	if err != nil {
		return nil, err
	}
	var tr TokenResponse
	_ = json.Unmarshal(body, &tr)
	if tr.Error != "" {
		return nil, fmt.Errorf("TikTok token exchange error: %s", firstNonEmpty(tr.ErrorDesc, tr.Error))
	}
	if status < 200 || status >= 300 || tr.AccessToken == "" {
		return nil, fmt.Errorf("TikTok token exchange failed: HTTP %d", status)
	}
	return &tr, nil
}

// RefreshToken refreshes an expired access token. A rejected refresh token is
// reported as access_token_invalid so the user is asked to reconnect.
func (c *Client) RefreshToken(ctx context.Context, refreshToken string) (*TokenResponse, error) {
	status, body, err := c.postForm(ctx, url.Values{
		"client_key": {c.clientKey}, "client_secret": {c.clientSecret},
		"grant_type": {"refresh_token"}, "refresh_token": {refreshToken},
	})
	if err != nil {
		return nil, err
	}
	var tr TokenResponse
	_ = json.Unmarshal(body, &tr)
	if tr.Error != "" {
		return nil, &APIError{
			Code:       "access_token_invalid",
			Message:    "refresh failed: " + firstNonEmpty(tr.ErrorDesc, tr.Error),
			HTTPStatus: status,
		}
	}
	if status < 200 || status >= 300 || tr.AccessToken == "" {
		return nil, &APIError{Code: fmt.Sprintf("http_%d", status), Message: truncate(string(body), 500), HTTPStatus: status}
	}
	return &tr, nil
}

// QueryCreatorInfo is required before rendering the post page and before publishing.
func (c *Client) QueryCreatorInfo(ctx context.Context, accessToken string) (*CreatorInfo, error) {
	status, body, err := c.postJSON(ctx, creatorInfoURL, accessToken, nil)
	if err != nil {
		return nil, err
	}
	data, err := ParseAPIResponse(status, body)
	if err != nil {
		return nil, err
	}
	var info CreatorInfo
	if err := json.Unmarshal(data, &info); err != nil {
		return nil, fmt.Errorf("decode creator_info: %w", err)
	}
	return &info, nil
}

// InitPublish starts a Direct Post. TikTok downloads the file from videoURL, which
// must live under a URL prefix verified in the TikTok developer portal.
func (c *Client) InitPublish(ctx context.Context, accessToken string, info PostInfo, videoURL string) (string, error) {
	payload := map[string]any{
		"post_info":   info,
		"source_info": map[string]string{"source": "PULL_FROM_URL", "video_url": videoURL},
	}
	status, body, err := c.postJSON(ctx, publishInitURL, accessToken, payload)
	if err != nil {
		return "", err
	}
	data, err := ParseAPIResponse(status, body)
	if err != nil {
		return "", err
	}
	var out struct {
		PublishID string `json:"publish_id"`
	}
	_ = json.Unmarshal(data, &out)
	slog.Info("init_publish ok", "publish_id", out.PublishID)
	return out.PublishID, nil
}

// CheckPublishStatus fetches the publish status for a publish_id.
func (c *Client) CheckPublishStatus(ctx context.Context, accessToken, publishID string) (*PublishStatus, error) {
	status, body, err := c.postJSON(ctx, publishStatusURL, accessToken, map[string]string{"publish_id": publishID})
	if err != nil {
		return nil, err
	}
	data, err := ParseAPIResponse(status, body)
	if err != nil {
		return nil, err
	}
	var ps PublishStatus
	if err := json.Unmarshal(data, &ps); err != nil {
		return nil, err
	}
	return &ps, nil
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}
