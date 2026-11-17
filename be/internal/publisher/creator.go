package publisher

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"time"

	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/tiktok"
)

// ValidAccessToken returns a usable access token, refreshing it when it expires soon.
// A refreshed token pair is persisted right away.
func (p *Publisher) ValidAccessToken(ctx context.Context, a *model.TikTokAccount) (string, error) {
	now := time.Now()
	if a.TokenExpiresAt.After(now.Add(p.cfg.TokenRefreshBuffer)) {
		return p.box.Decrypt(a.AccessToken)
	}
	return p.RefreshTokens(ctx, a)
}

// RefreshTokens unconditionally trades the refresh token for a new token pair and
// persists it.
func (p *Publisher) RefreshTokens(ctx context.Context, a *model.TikTokAccount) (string, error) {
	refresh, err := p.box.Decrypt(a.RefreshToken)
	if err != nil {
		return "", err
	}
	tr, err := p.tiktok.RefreshToken(ctx, refresh)
	if err != nil {
		return "", err
	}
	newRefresh := tr.RefreshToken
	if newRefresh == "" {
		newRefresh = refresh
	}
	expiresIn := tr.ExpiresIn
	if expiresIn <= 0 {
		expiresIn = 86400
	}
	if a.AccessToken, err = p.box.Encrypt(tr.AccessToken); err != nil {
		return "", err
	}
	if a.RefreshToken, err = p.box.Encrypt(newRefresh); err != nil {
		return "", err
	}
	now := time.Now()
	a.TokenExpiresAt = now.Add(time.Duration(expiresIn) * time.Second)
	a.UpdatedAt = now
	if err := p.store.SaveAccount(ctx, a); err != nil {
		return "", err
	}
	slog.Info("refreshed TikTok access token", "account", a.ID)
	return tr.AccessToken, nil
}

// ApplyCreatorInfo copies creator_info fields onto the account and marks it able to post.
func ApplyCreatorInfo(a *model.TikTokAccount, info *tiktok.CreatorInfo) {
	if info.Nickname != "" {
		n := info.Nickname
		a.TikTokNickname = &n
	}
	if info.AvatarURL != "" {
		u := info.AvatarURL
		a.AvatarURL = &u
	}
	opts := info.PrivacyLevelOptions
	if opts == nil {
		opts = []string{}
	}
	a.PrivacyLevelOptions, _ = json.Marshal(map[string]any{"options": opts})
	a.MaxVideoDurationSec = info.MaxVideoDurationSec
	a.CommentDisabled = info.CommentDisabled
	a.DuetDisabled = info.DuetDisabled
	a.StitchDisabled = info.StitchDisabled
	// creator_info has no "can post" flag: a successful response means the creator can
	// post; inability to post is reported via error codes (spam_risk_too_many_posts,
	// spam_risk_user_banned_from_posting, reached_active_user_cap).
	a.CanPost = true
	a.CanPostReason = nil
	a.UpdatedAt = time.Now()
}

// MarkCannotPost records why the creator cannot post right now.
func MarkCannotPost(a *model.TikTokAccount, reason string) {
	if len(reason) > 512 {
		reason = reason[:512]
	}
	a.CanPost = false
	a.CanPostReason = &reason
	a.UpdatedAt = time.Now()
}

// CreatorSync is the outcome of SyncCreatorInfo.
type CreatorSync struct {
	AccessToken string
	Info        *tiktok.CreatorInfo
	Error       string // user-facing message
	Transient   bool   // worth retrying later (network/5xx/rate limit)
}

func (c *CreatorSync) OK() bool { return c.Info != nil }

// SyncCreatorInfo refreshes the token and creator_info and persists the account. It
// never fails for TikTok/network errors: on failure the account is marked
// can_post=false with a user-facing reason, so the UI shows "try again later"
// instead of letting the user post.
func (p *Publisher) SyncCreatorInfo(ctx context.Context, a *model.TikTokAccount) CreatorSync {
	token, err := p.ValidAccessToken(ctx, a)
	var info *tiktok.CreatorInfo
	if err == nil {
		info, err = p.tiktok.QueryCreatorInfo(ctx, token)
	}
	if err != nil {
		var res CreatorSync
		if apiErr, ok := tiktok.AsAPIError(err); ok {
			slog.Warn("creator_info failed", "account", a.ID, "err", apiErr, "log_id", apiErr.LogID)
			res = CreatorSync{Error: apiErr.UserMessage(), Transient: apiErr.Transient()}
		} else {
			slog.Error("creator_info failed", "account", a.ID, "err", err)
			res = CreatorSync{Error: "Could not reach TikTok. Please try again later.", Transient: true}
		}
		MarkCannotPost(a, res.Error)
		p.saveAccount(a)
		return res
	}
	ApplyCreatorInfo(a, info)
	p.saveAccount(a)
	return CreatorSync{AccessToken: token, Info: info}
}

func (p *Publisher) saveAccount(a *model.TikTokAccount) {
	// Detached: the state must be recorded even if the request was cancelled.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(context.Background()), 15*time.Second)
	defer cancel()
	if err := p.store.SaveAccount(ctx, a); err != nil && !errors.Is(err, context.Canceled) {
		slog.Error("failed to save account", "account", a.ID, "err", err)
	}
}
