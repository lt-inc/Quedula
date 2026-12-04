package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/publisher"
	"github.com/lt-inc/naebalus/be/internal/storage"
	"github.com/lt-inc/naebalus/be/internal/store"
)

const (
	avatarDownloadTimeout = 10 * time.Second
	maxAvatarBytes        = 5 << 20
)

type accountOut struct {
	ID                  uuid.UUID       `json:"id"`
	Platform            string          `json:"platform"`   // tiktok | youtube
	ChannelID           *string         `json:"channel_id"` // youtube only
	ChannelTitle        *string         `json:"channel_title"`
	ChannelURL          *string         `json:"channel_url"`
	TikTokUsername      string          `json:"tiktok_username"` // youtube: channel title
	TikTokNickname      *string         `json:"tiktok_nickname"`
	AvatarURL           *string         `json:"avatar_url"` // proxied via /accounts/{id}/avatar, or null
	TokenExpiresAt      time.Time       `json:"token_expires_at"`
	PrivacyLevelOptions json.RawMessage `json:"privacy_level_options"`
	MaxVideoDurationSec *int            `json:"max_video_duration_sec"`
	CommentDisabled     bool            `json:"comment_disabled"`
	DuetDisabled        bool            `json:"duet_disabled"`
	StitchDisabled      bool            `json:"stitch_disabled"`
	CanPost             bool            `json:"can_post"`
	CanPostReason       *string         `json:"can_post_reason"`
	CreatedAt           time.Time       `json:"created_at"`
	UpdatedAt           time.Time       `json:"updated_at"`
}

func toAccountOut(a *model.TikTokAccount) accountOut {
	var avatar *string
	if a.AvatarKey != nil && *a.AvatarKey != "" {
		u := "/api/accounts/" + a.ID.String() + "/avatar?v=" + strconv.FormatInt(a.UpdatedAt.Unix(), 10)
		avatar = &u
	}
	opts := a.PrivacyLevelOptions
	if len(opts) == 0 {
		opts = json.RawMessage("{}")
	}
	platform := a.Platform
	if platform == "" {
		platform = model.PlatformTikTok
	}
	username := a.TikTokUsername
	var chID, chTitle, chURL *string
	if platform == model.PlatformYouTube {
		id := a.TikTokUsername
		chID = &id
		chTitle = a.TikTokNickname
		u := "https://www.youtube.com/channel/" + id
		chURL = &u
		if a.TikTokNickname != nil && *a.TikTokNickname != "" {
			username = *a.TikTokNickname
		}
	}
	return accountOut{
		Platform: platform, ChannelID: chID, ChannelTitle: chTitle, ChannelURL: chURL,
		ID: a.ID, TikTokUsername: username, TikTokNickname: a.TikTokNickname, AvatarURL: avatar,
		TokenExpiresAt: a.TokenExpiresAt, PrivacyLevelOptions: opts, MaxVideoDurationSec: a.MaxVideoDurationSec,
		CommentDisabled: a.CommentDisabled, DuetDisabled: a.DuetDisabled, StitchDisabled: a.StitchDisabled,
		CanPost: a.CanPost, CanPostReason: a.CanPostReason, CreatedAt: a.CreatedAt, UpdatedAt: a.UpdatedAt,
	}
}

// ownedAccount loads an account and checks that it belongs to the user.
func (s *Server) ownedAccount(ctx context.Context, id uuid.UUID, u *model.User) (*model.TikTokAccount, error) {
	a, err := s.store.AccountByID(ctx, id)
	if err != nil {
		return nil, notFoundOr(err, http.StatusNotFound, "Account not found")
	}
	if a.UserID != u.ID {
		return nil, httpErr(http.StatusForbidden, "Forbidden")
	}
	return a, nil
}

func (s *Server) listAccounts(w http.ResponseWriter, r *http.Request, u *model.User) error {
	accounts, err := s.store.AccountsByUser(r.Context(), u.ID)
	if err != nil {
		return err
	}
	out := make([]accountOut, 0, len(accounts))
	for _, a := range accounts {
		out = append(out, toAccountOut(a))
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) deleteTikTokAccount(w http.ResponseWriter, r *http.Request, u *model.User) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	a, err := s.ownedAccount(r.Context(), id, u)
	if err != nil {
		return err
	}
	if err := s.store.DeleteAccount(r.Context(), a.ID); err != nil {
		return publishingError(err)
	}
	if a.AvatarKey != nil {
		if err := s.storage.Delete(r.Context(), *a.AvatarKey); err != nil {
			slog.Warn("could not delete avatar", "account", a.ID, "err", err)
		}
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// refreshAccount refreshes the TikTok tokens and creator info.
func (s *Server) refreshAccount(w http.ResponseWriter, r *http.Request, u *model.User) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	a, err := s.ownedAccount(r.Context(), id, u)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()

	fail := func(err error) error {
		slog.Error("failed to refresh account", "account", id, "err", err)
		return httpErr(http.StatusBadGateway, "TikTok refresh failed: "+err.Error())
	}
	if a.Platform == model.PlatformYouTube {
		if err := s.refreshYouTube(ctx, a); err != nil {
			return fail(err)
		}
		writeJSON(w, http.StatusOK, toAccountOut(a))
		return nil
	}
	token, err := s.pub.RefreshTokens(ctx, a)
	if err != nil {
		return fail(err)
	}
	info, err := s.tiktok.QueryCreatorInfo(ctx, token)
	if err != nil {
		return fail(err)
	}
	publisher.ApplyCreatorInfo(a, info)
	// Always re-download the avatar on refresh: TikTok may serve different bytes under
	// the same URL, so a URL equality check is not a reliable guard.
	s.storeAvatar(ctx, a)
	if err := s.store.SaveAccount(ctx, a); err != nil {
		return fail(err)
	}
	slog.Info("refreshed account", "account", id)
	writeJSON(w, http.StatusOK, toAccountOut(a))
	return nil
}

// avatar streams the stored avatar. It is public: avatars are shown in <img> tags.
func (s *Server) avatar(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	a, err := s.store.AccountByID(r.Context(), id)
	if err != nil || a.AvatarKey == nil || *a.AvatarKey == "" {
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return err
		}
		return httpErr(http.StatusNotFound, "Avatar not found")
	}
	_, ctype, err := s.storage.Stat(r.Context(), *a.AvatarKey)
	if err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			return httpErr(http.StatusNotFound, "Avatar not found")
		}
		return err
	}
	rc, err := s.storage.Get(r.Context(), *a.AvatarKey, 0, 0)
	if err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			return httpErr(http.StatusNotFound, "Avatar not found")
		}
		return err
	}
	defer rc.Close()
	if ctype == "" || ctype == "application/octet-stream" {
		ctype = "image/jpeg"
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Cache-Control", "public, max-age=86400")
	_, _ = io.Copy(w, rc)
	return nil
}

// storeAvatar downloads the TikTok avatar into MinIO and updates a.AvatarKey. Failures
// are logged and leave the account untouched.
func (s *Server) storeAvatar(ctx context.Context, a *model.TikTokAccount) {
	if a.AvatarURL == nil || *a.AvatarURL == "" {
		return
	}
	dctx, cancel := context.WithTimeout(ctx, avatarDownloadTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(dctx, http.MethodGet, *a.AvatarURL, nil)
	if err != nil {
		slog.Warn("bad avatar URL", "account", a.ID, "err", err)
		return
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		slog.Warn("failed to download avatar", "account", a.ID, "err", err)
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		slog.Warn("failed to download avatar", "account", a.ID, "status", resp.StatusCode)
		return
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxAvatarBytes))
	if err != nil {
		slog.Warn("failed to read avatar", "account", a.ID, "err", err)
		return
	}
	ctype := strings.TrimSpace(strings.SplitN(resp.Header.Get("Content-Type"), ";", 2)[0])
	if ctype == "" {
		ctype = "image/jpeg"
	}
	key := fmt.Sprintf("avatars/%s.jpg", a.ID)
	if err := s.storage.UploadBytes(ctx, key, data, ctype); err != nil {
		slog.Warn("failed to upload avatar", "account", a.ID, "err", err)
		return
	}
	a.AvatarKey = &key
	slog.Info("stored avatar", "account", a.ID, "key", key)
}

// connectAccount finishes the OAuth flow: exchanges the code and creates or updates
// the TikTok account of the user.
func (s *Server) connectAccount(ctx context.Context, user *model.User, code string) error {
	tr, err := s.tiktok.ExchangeCode(ctx, code)
	if err != nil {
		return err
	}
	info, err := s.tiktok.QueryCreatorInfo(ctx, tr.AccessToken)
	if err != nil {
		return err
	}
	username := info.Username
	if username == "" {
		username = tr.OpenID
	}
	expiresIn := tr.ExpiresIn
	if expiresIn <= 0 {
		expiresIn = 86400
	}
	access, err := s.box.Encrypt(tr.AccessToken)
	if err != nil {
		return err
	}
	refresh, err := s.box.Encrypt(tr.RefreshToken)
	if err != nil {
		return err
	}
	expires := time.Now().Add(time.Duration(expiresIn) * time.Second)

	existing, err := s.store.AccountByUsername(ctx, user.ID, model.PlatformTikTok, username)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	if existing == nil {
		a := &model.TikTokAccount{
			UserID: user.ID, TikTokUsername: username, AccessToken: access, RefreshToken: refresh,
			TokenExpiresAt: expires,
		}
		publisher.ApplyCreatorInfo(a, info)
		if err := s.store.InsertAccount(ctx, a); err != nil {
			return err
		}
		s.storeAvatar(ctx, a) // needs a.ID, hence after the insert
		if a.AvatarKey != nil {
			if err := s.store.SaveAccount(ctx, a); err != nil {
				return err
			}
		}
		slog.Info("created TikTok account", "account", a.ID, "user", user.ID)
		return nil
	}

	a := existing
	oldAvatarURL := a.AvatarURL
	publisher.ApplyCreatorInfo(a, info)
	a.AccessToken, a.RefreshToken, a.TokenExpiresAt = access, refresh, expires
	urlChanged := a.AvatarURL != nil && (oldAvatarURL == nil || *oldAvatarURL != *a.AvatarURL)
	if a.AvatarURL != nil && (urlChanged || a.AvatarKey == nil) {
		s.storeAvatar(ctx, a)
	}
	if err := s.store.SaveAccount(ctx, a); err != nil {
		return err
	}
	slog.Info("updated TikTok account", "account", a.ID, "user", user.ID)
	return nil
}
