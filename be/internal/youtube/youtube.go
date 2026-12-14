// Package youtube is a client for Google OAuth and the YouTube Data API v3 (channels.list
// and resumable videos.insert).
package youtube

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	authorizeURL = "https://accounts.google.com/o/oauth2/v2/auth"
	tokenURL     = "https://oauth2.googleapis.com/token"
	channelsURL  = "https://www.googleapis.com/youtube/v3/channels?part=id,snippet&mine=true"
	uploadURL    = "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status"

	// Reading the selected channel and checking upload status need readonly.
	Scope = "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload"

	// ChunkSize is the size of one resumable upload request (a multiple of 256 KiB).
	ChunkSize = 8 << 20
)

// ErrInvalidGrant means the refresh token was revoked or expired: the user must reconnect.
var ErrInvalidGrant = errors.New("youtube: invalid_grant")

// ErrSessionGone means the resumable upload session no longer exists (404/410).
var ErrSessionGone = errors.New("youtube: upload session expired")

// ErrChannelCount: the Google account has no or several channels.
var ErrChannelCount = errors.New("youtube: expected exactly one channel")

// APIError is a non-2xx answer from Google.
type APIError struct {
	HTTPStatus int
	Reason     string
	Message    string
}

func (e *APIError) Error() string {
	return fmt.Sprintf("youtube: HTTP %d %s: %s", e.HTTPStatus, e.Reason, e.Message)
}

// Transient reports 429 and 5xx answers that are worth retrying.
func (e *APIError) Transient() bool { return e.HTTPStatus == 429 || e.HTTPStatus >= 500 }

// AsAPIError unwraps an *APIError.
func AsAPIError(err error) (*APIError, bool) {
	var e *APIError
	if errors.As(err, &e) {
		return e, true
	}
	return nil, false
}

// UserMessage is safe to show to the end user.
func (e *APIError) UserMessage() string {
	switch e.Reason {
	case "quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded":
		return "YouTube API quota exceeded. Try again after the daily quota resets."
	case "uploadLimitExceeded":
		return "YouTube upload limit reached for this channel. Try again later."
	case "youtubeSignupRequired", "channelNotFound":
		return "This Google account has no YouTube channel."
	case "forbidden", "insufficientPermissions", "authError":
		return "YouTube authorization failed. Please reconnect this channel."
	case "invalidTitle", "invalidDescription", "invalidTags", "invalidCategoryId", "invalidVideoMetadata":
		return "YouTube rejected the video metadata (" + e.Reason + ")."
	}
	if e.Transient() {
		return "YouTube is temporarily unavailable. Please try again later."
	}
	if e.HTTPStatus == http.StatusUnauthorized {
		return "YouTube authorization expired. Please reconnect this channel."
	}
	r := e.Reason
	if r == "" {
		r = strconv.Itoa(e.HTTPStatus)
	}
	return "YouTube error: " + r
}

type Client struct {
	clientID, clientSecret, redirectURI string
	http                                *http.Client // API calls (30s timeout)
	upload                              *http.Client // chunk uploads (long timeout)
}

// NewClient builds a client. Neither HTTP client ever follows redirects.
func NewClient(clientID, clientSecret, redirectURI string) *Client {
	noRedirect := func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &Client{
		clientID: clientID, clientSecret: clientSecret, redirectURI: redirectURI,
		http:   &http.Client{Timeout: 30 * time.Second, CheckRedirect: noRedirect},
		upload: &http.Client{Timeout: 10 * time.Minute, CheckRedirect: noRedirect},
	}
}

// Enabled reports whether Google credentials are configured.
func (c *Client) Enabled() bool {
	return c != nil && c.clientID != "" && c.clientSecret != ""
}

// ---- PKCE ----

// NewVerifier returns a random PKCE code verifier.
func NewVerifier() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// Challenge is the S256 code challenge of a verifier.
func Challenge(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

// BuildAuthURL builds the Google consent URL (offline access, forced consent so a refresh
// token is always issued, PKCE S256).
func (c *Client) BuildAuthURL(state, verifier string) string {
	q := url.Values{
		"client_id":             {c.clientID},
		"redirect_uri":          {c.redirectURI},
		"response_type":         {"code"},
		"scope":                 {Scope},
		"access_type":           {"offline"},
		"prompt":                {"consent"},
		"state":                 {state},
		"code_challenge":        {Challenge(verifier)},
		"code_challenge_method": {"S256"},
	}
	return authorizeURL + "?" + q.Encode()
}

// ---- tokens ----

type Token struct {
	AccessToken  string
	RefreshToken string // empty on refresh responses
	ExpiresIn    int
}

func (c *Client) tokenRequest(ctx context.Context, form url.Values) (*Token, error) {
	form.Set("client_id", c.clientID)
	form.Set("client_secret", c.clientSecret)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, tokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	status, body, _, err := doRead(c.http, req)
	if err != nil {
		return nil, err
	}
	var out struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
		ExpiresIn    int    `json:"expires_in"`
		Error        string `json:"error"`
		Description  string `json:"error_description"`
	}
	_ = json.Unmarshal(body, &out)
	if status < 200 || status > 299 || out.AccessToken == "" {
		if out.Error == "invalid_grant" {
			return nil, ErrInvalidGrant
		}
		return nil, &APIError{HTTPStatus: status, Reason: out.Error, Message: out.Description}
	}
	return &Token{AccessToken: out.AccessToken, RefreshToken: out.RefreshToken, ExpiresIn: out.ExpiresIn}, nil
}

func (c *Client) ExchangeCode(ctx context.Context, code, verifier string) (*Token, error) {
	return c.tokenRequest(ctx, url.Values{
		"grant_type": {"authorization_code"}, "code": {code},
		"redirect_uri": {c.redirectURI}, "code_verifier": {verifier},
	})
}

func (c *Client) Refresh(ctx context.Context, refreshToken string) (*Token, error) {
	return c.tokenRequest(ctx, url.Values{"grant_type": {"refresh_token"}, "refresh_token": {refreshToken}})
}

// ---- channel ----

type Channel struct {
	ID, Title, ThumbnailURL string
}

// MyChannel returns the single channel of the token's account.
func (c *Client) MyChannel(ctx context.Context, accessToken string) (*Channel, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, channelsURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	status, body, _, err := doRead(c.http, req)
	if err != nil {
		return nil, err
	}
	if status < 200 || status > 299 {
		return nil, parseAPIError(status, body)
	}
	var out struct {
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title      string `json:"title"`
				Thumbnails map[string]struct {
					URL string `json:"url"`
				} `json:"thumbnails"`
			} `json:"snippet"`
		} `json:"items"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, err
	}
	if len(out.Items) != 1 || out.Items[0].ID == "" {
		return nil, ErrChannelCount
	}
	it := out.Items[0]
	ch := &Channel{ID: it.ID, Title: it.Snippet.Title}
	for _, k := range []string{"medium", "high", "default"} {
		if t, ok := it.Snippet.Thumbnails[k]; ok && t.URL != "" {
			ch.ThumbnailURL = t.URL
			break
		}
	}
	return ch, nil
}

// ---- resumable upload ----

// Metadata is the videos.insert request body.
type Metadata struct {
	Title, Description string
	Tags               []string
	CategoryID         string
	Privacy            string
	MadeForKids        bool
}

type metaBody struct {
	Snippet struct {
		Title       string   `json:"title"`
		Description string   `json:"description"`
		Tags        []string `json:"tags,omitempty"`
		CategoryID  string   `json:"categoryId"`
	} `json:"snippet"`
	Status struct {
		PrivacyStatus           string `json:"privacyStatus"`
		SelfDeclaredMadeForKids bool   `json:"selfDeclaredMadeForKids"`
	} `json:"status"`
}

// StartSession opens a resumable upload session and returns its URI. Opening a session
// creates no video, so it is always safe to repeat.
func (c *Client) StartSession(ctx context.Context, accessToken string, m Metadata, size int64, contentType string) (string, error) {
	var mb metaBody
	mb.Snippet.Title, mb.Snippet.Description, mb.Snippet.Tags = m.Title, m.Description, m.Tags
	mb.Snippet.CategoryID = m.CategoryID
	if mb.Snippet.CategoryID == "" {
		mb.Snippet.CategoryID = "22"
	}
	mb.Status.PrivacyStatus, mb.Status.SelfDeclaredMadeForKids = m.Privacy, m.MadeForKids
	payload, err := json.Marshal(mb)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, uploadURL, bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	if contentType == "" {
		contentType = "video/*"
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Content-Type", "application/json; charset=UTF-8")
	req.Header.Set("X-Upload-Content-Length", strconv.FormatInt(size, 10))
	req.Header.Set("X-Upload-Content-Type", contentType)
	status, body, hdr, err := doRead(c.http, req)
	if err != nil {
		return "", err
	}
	if status < 200 || status > 299 {
		return "", parseAPIError(status, body)
	}
	loc := hdr.Get("Location")
	if loc == "" {
		return "", errors.New("youtube: upload session response has no Location")
	}
	return loc, nil
}

// UploadResult is the state of an upload session after a request.
type UploadResult struct {
	Done    bool
	Offset  int64  // bytes YouTube holds (when !Done)
	VideoID string // when Done
	Privacy string // privacyStatus reported by YouTube (when Done)
}

// ParseRange reads a "Range: bytes=0-N" header of a 308 answer and returns the number of
// bytes the server holds (N+1); a missing header means nothing was received.
func ParseRange(h string) (int64, error) {
	h = strings.TrimSpace(h)
	if h == "" {
		return 0, nil
	}
	rest, ok := strings.CutPrefix(h, "bytes=")
	if !ok {
		return 0, fmt.Errorf("youtube: bad Range header %q", h)
	}
	_, last, ok := strings.Cut(rest, "-")
	if !ok {
		return 0, fmt.Errorf("youtube: bad Range header %q", h)
	}
	n, err := strconv.ParseInt(last, 10, 64)
	if err != nil || n < 0 {
		return 0, fmt.Errorf("youtube: bad Range header %q", h)
	}
	return n + 1, nil
}

// ParseUploadResponse interprets the answer to a status query or chunk PUT.
// 308 -> resume incomplete; 200/201 -> finished video; 404/410 -> ErrSessionGone;
// everything else -> *APIError.
func ParseUploadResponse(status int, rangeHeader string, body []byte) (*UploadResult, error) {
	switch {
	case status == http.StatusPermanentRedirect:
		off, err := ParseRange(rangeHeader)
		if err != nil {
			return nil, err
		}
		return &UploadResult{Offset: off}, nil
	case status == http.StatusOK || status == http.StatusCreated:
		var v struct {
			ID     string `json:"id"`
			Status struct {
				PrivacyStatus string `json:"privacyStatus"`
			} `json:"status"`
		}
		if err := json.Unmarshal(body, &v); err != nil || v.ID == "" {
			return nil, errors.New("youtube: upload finished but the response has no video id")
		}
		return &UploadResult{Done: true, VideoID: v.ID, Privacy: v.Status.PrivacyStatus}, nil
	case status == http.StatusNotFound || status == http.StatusGone:
		return nil, ErrSessionGone
	}
	return nil, parseAPIError(status, body)
}

// QueryStatus asks the session how many bytes it already holds ("bytes */size").
func (c *Client) QueryStatus(ctx context.Context, accessToken, sessionURI string, size int64) (*UploadResult, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, sessionURI, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Content-Range", "bytes */"+strconv.FormatInt(size, 10))
	status, body, hdr, err := doRead(c.http, req)
	if err != nil {
		return nil, err
	}
	return ParseUploadResponse(status, hdr.Get("Range"), body)
}

// UploadChunk sends n bytes of r as bytes offset..offset+n-1 of size. A transport error
// (non-API error) means the outcome of the request is unknown.
func (c *Client) UploadChunk(ctx context.Context, accessToken, sessionURI string, offset, size int64, r io.Reader, n int64) (*UploadResult, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, sessionURI, io.LimitReader(r, n))
	if err != nil {
		return nil, err
	}
	req.ContentLength = n
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", offset, offset+n-1, size))
	status, body, hdr, err := doRead(c.upload, req)
	if err != nil {
		return nil, err
	}
	return ParseUploadResponse(status, hdr.Get("Range"), body)
}

// VideoURL is the public watch URL.
func VideoURL(id string) string { return "https://www.youtube.com/watch?v=" + id }

// ---- helpers ----

func doRead(cl *http.Client, req *http.Request) (int, []byte, http.Header, error) {
	resp, err := cl.Do(req)
	if err != nil {
		return 0, nil, nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return 0, nil, nil, err
	}
	return resp.StatusCode, body, resp.Header, nil
}

func parseAPIError(status int, body []byte) *APIError {
	var v struct {
		Error struct {
			Message string `json:"message"`
			Errors  []struct {
				Reason string `json:"reason"`
			} `json:"errors"`
		} `json:"error"`
	}
	_ = json.Unmarshal(body, &v)
	e := &APIError{HTTPStatus: status, Message: v.Error.Message}
	if len(v.Error.Errors) > 0 {
		e.Reason = v.Error.Errors[0].Reason
	}
	if e.Message == "" {
		m := string(body)
		if len(m) > 300 {
			m = m[:300]
		}
		e.Message = m
	}
	return e
}
