package api

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
	"github.com/lt-inc/naebalus/be/internal/youtube"
)

const youtubeCallbackTTL = 60 * time.Second

var youtubePrivacyOptions = json.RawMessage(`{"options":["public","unlisted","private"]}`)

// youtubeLogin starts the Google OAuth flow. The state is the Fernet-encrypted
// "<user id>.<PKCE verifier>" (random IV, 5 minute TTL), so no server-side session is needed
// and the verifier never reaches the browser in clear text.
func (s *Server) youtubeLogin(w http.ResponseWriter, r *http.Request, u *model.User) error {
	if !s.yt.Enabled() {
		s.redirect(w, r, "/dashboard?error=youtube_not_configured")
		return nil
	}
	verifier, err := youtube.NewVerifier()
	if err != nil {
		return err
	}
	state, err := s.box.Encrypt(u.ID.String() + "." + verifier)
	if err != nil {
		return err
	}
	http.Redirect(w, r, s.yt.BuildAuthURL(state, verifier), http.StatusTemporaryRedirect)
	return nil
}

// parseYouTubeState is the inverse of the state built in youtubeLogin.
func parseYouTubeState(raw string) (uuid.UUID, string, error) {
	idStr, verifier, ok := strings.Cut(raw, ".")
	if !ok || verifier == "" {
		return uuid.Nil, "", errors.New("malformed state")
	}
	id, err := uuid.Parse(idStr)
	return id, verifier, err
}

func (s *Server) youtubeCallback(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	if e := q.Get("error"); e != "" {
		slog.Error("YouTube OAuth error", "error", e)
		s.redirect(w, r, "/dashboard?error="+url.QueryEscape(e))
		return nil
	}
	code, state := q.Get("code"), q.Get("state")
	if code == "" {
		s.redirect(w, r, "/dashboard?error=missing_code")
		return nil
	}
	if state == "" {
		s.redirect(w, r, "/dashboard?error=missing_state")
		return nil
	}
	if !s.yt.Enabled() {
		s.redirect(w, r, "/dashboard?error=youtube_not_configured")
		return nil
	}
	raw, err := s.box.DecryptWithTTL(state, oauthStateMaxAge)
	userID, verifier, perr := parseYouTubeState(raw)
	if err != nil || perr != nil {
		s.redirect(w, r, "/login?error=expired_state")
		return nil
	}
	user, err := s.store.UserByID(r.Context(), userID)
	if errors.Is(err, store.ErrNotFound) {
		s.redirect(w, r, "/login?error=user_not_found")
		return nil
	}
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(r.Context(), youtubeCallbackTTL)
	defer cancel()
	if err := s.connectYouTube(ctx, user, code, verifier); err != nil {
		slog.Error("YouTube callback failed", "user", user.ID, "err", err)
		reason := "callback_failed"
		if errors.Is(err, youtube.ErrChannelCount) {
			reason = "youtube_channel_count"
		}
		s.redirect(w, r, "/dashboard?error="+reason)
		return nil
	}
	s.redirect(w, r, "/dashboard?account_added=true")
	return nil
}

// connectYouTube exchanges the code, loads the (single) channel and creates or updates the
// user's YouTube account. Tokens are encrypted exactly like TikTok ones.
func (s *Server) connectYouTube(ctx context.Context, user *model.User, code, verifier string) error {
	tok, err := s.yt.ExchangeCode(ctx, code, verifier)
	if err != nil {
		return err
	}
	ch, err := s.yt.MyChannel(ctx, tok.AccessToken)
	if err != nil {
		return err
	}
	existing, err := s.store.AccountByUsername(ctx, user.ID, model.PlatformYouTube, ch.ID)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	if tok.RefreshToken == "" && existing == nil {
		return errors.New("Google returned no refresh token")
	}
	access, err := s.box.Encrypt(tok.AccessToken)
	if err != nil {
		return err
	}
	refresh := ""
	if tok.RefreshToken != "" {
		if refresh, err = s.box.Encrypt(tok.RefreshToken); err != nil {
			return err
		}
	}
	expiresIn := tok.ExpiresIn
	if expiresIn <= 0 {
		expiresIn = 3600
	}
	expires := time.Now().Add(time.Duration(expiresIn) * time.Second)

	a := existing
	if a == nil {
		a = &model.TikTokAccount{Platform: model.PlatformYouTube, UserID: user.ID, TikTokUsername: ch.ID}
	}
	applyChannel(a, ch)
	a.AccessToken, a.TokenExpiresAt = access, expires
	if refresh != "" {
		a.RefreshToken = refresh
	}
	if existing == nil {
		if err := s.store.InsertAccount(ctx, a); err != nil {
			return err
		}
		s.storeAvatar(ctx, a) // needs a.ID
		if a.AvatarKey != nil {
			if err := s.store.SaveAccount(ctx, a); err != nil {
				return err
			}
		}
		slog.Info("created YouTube account", "account", a.ID, "user", user.ID)
		return nil
	}
	s.storeAvatar(ctx, a)
	if err := s.store.SaveAccount(ctx, a); err != nil {
		return err
	}
	slog.Info("updated YouTube account", "account", a.ID, "user", user.ID)
	return nil
}

// applyChannel copies channel info onto the account and marks it able to post.
func applyChannel(a *model.TikTokAccount, ch *youtube.Channel) {
	title := ch.Title
	a.TikTokNickname = &title
	if ch.ThumbnailURL != "" {
		u := ch.ThumbnailURL
		a.AvatarURL = &u
	}
	a.PrivacyLevelOptions = youtubePrivacyOptions
	a.MaxVideoDurationSec = nil
	a.CommentDisabled, a.DuetDisabled, a.StitchDisabled = false, false, false
	a.CanPost, a.CanPostReason = true, nil
	a.UpdatedAt = time.Now()
}

// refreshYouTube refreshes the token and channel info of a YouTube account.
func (s *Server) refreshYouTube(ctx context.Context, a *model.TikTokAccount) error {
	token, err := s.pub.RefreshYouTubeTokens(ctx, a)
	if err != nil {
		return err
	}
	ch, err := s.yt.MyChannel(ctx, token)
	if err != nil {
		return err
	}
	applyChannel(a, ch)
	s.storeAvatar(ctx, a)
	return s.store.SaveAccount(ctx, a)
}
