package publisher

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/rules"
	"github.com/lt-inc/naebalus/be/internal/storage"
	"github.com/lt-inc/naebalus/be/internal/store"
	"github.com/lt-inc/naebalus/be/internal/youtube"
)

const (
	UnconfirmedYouTube = "Quedula did not receive YouTube's confirmation of this upload. It may or may not have " +
		"been published - check YouTube Studio before scheduling it again."
	youTubeReconnect = "YouTube authorization expired or was revoked. Please reconnect this channel."

	// YouTubeRetryWindow: how long after the scheduled time transient failures are still retried.
	YouTubeRetryWindow = 24 * time.Hour
	ytChunkAttempts    = 5
)

// ytBackoff is the pause before retry n (0-based); a variable so tests can shorten it.
var ytBackoff = func(n int) time.Duration { return time.Duration(2<<n) * time.Second }

// SetYouTube enables YouTube publishing.
func (p *Publisher) SetYouTube(c *youtube.Client) { p.yt = c }

// YouTube returns the YouTube client (may be nil / disabled).
func (p *Publisher) YouTube() *youtube.Client { return p.yt }

// ValidYouTubeToken returns a usable access token, refreshing it when it expires soon.
func (p *Publisher) ValidYouTubeToken(ctx context.Context, a *model.TikTokAccount) (string, error) {
	if a.TokenExpiresAt.After(time.Now().Add(p.cfg.TokenRefreshBuffer)) {
		return p.box.Decrypt(a.AccessToken)
	}
	return p.RefreshYouTubeTokens(ctx, a)
}

// RefreshYouTubeTokens trades the refresh token for a new access token and persists it.
// invalid_grant marks the account as needing a reconnect and returns youtube.ErrInvalidGrant.
func (p *Publisher) RefreshYouTubeTokens(ctx context.Context, a *model.TikTokAccount) (string, error) {
	if !p.yt.Enabled() {
		return "", errors.New("YouTube is not configured")
	}
	refresh, err := p.box.Decrypt(a.RefreshToken)
	if err != nil {
		return "", err
	}
	tok, err := p.yt.Refresh(ctx, refresh)
	if errors.Is(err, youtube.ErrInvalidGrant) {
		MarkCannotPost(a, youTubeReconnect)
		p.saveAccount(a)
		return "", err
	}
	if err != nil {
		return "", err
	}
	if a.AccessToken, err = p.box.Encrypt(tok.AccessToken); err != nil {
		return "", err
	}
	if tok.RefreshToken != "" {
		if a.RefreshToken, err = p.box.Encrypt(tok.RefreshToken); err != nil {
			return "", err
		}
	}
	expiresIn := tok.ExpiresIn
	if expiresIn <= 0 {
		expiresIn = 3600
	}
	now := time.Now()
	a.TokenExpiresAt = now.Add(time.Duration(expiresIn) * time.Second)
	a.CanPost, a.CanPostReason = true, nil
	a.UpdatedAt = now
	if err := p.store.SaveAccount(ctx, a); err != nil {
		return "", err
	}
	slog.Info("refreshed YouTube access token", "account", a.ID)
	return tok.AccessToken, nil
}

// ytRun carries the state of one upload attempt.
type ytRun struct {
	p       *Publisher
	sc      *model.Schedule
	video   *model.Video
	account *model.TikTokAccount
	token   string
	size    int64
}

// call runs f with the access token; on a 401 the token is refreshed once and f repeated.
func (r *ytRun) call(ctx context.Context, f func(token string) error) error {
	err := f(r.token)
	if api, ok := youtube.AsAPIError(err); ok && api.HTTPStatus == 401 {
		tok, rerr := r.p.RefreshYouTubeTokens(ctx, r.account)
		if rerr != nil {
			return rerr
		}
		r.token = tok
		return f(r.token)
	}
	return err
}

func isTransientYT(err error) bool {
	if err == nil || errors.Is(err, store.ErrYouTubeWindow) || errors.Is(err, store.ErrProjectQuota) {
		return false
	}
	if api, ok := youtube.AsAPIError(err); ok {
		return api.Transient()
	}
	// Anything that is not an API answer (network error, timeout) is transient.
	return !errors.Is(err, youtube.ErrInvalidGrant) && !errors.Is(err, youtube.ErrSessionGone)
}

func sleepCtx(ctx context.Context, d time.Duration) {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
	case <-t.C:
	}
}

// idempotent runs f, retrying transient failures with backoff. Only for requests that are
// safe to repeat (opening a session, status query, a non-final chunk).
func (r *ytRun) idempotent(ctx context.Context, f func(token string) error) error {
	var err error
	for i := 0; i < ytChunkAttempts; i++ {
		if err = r.call(ctx, f); err == nil || !isTransientYT(err) || ctx.Err() != nil {
			return err
		}
		slog.Warn("YouTube request failed, retrying", "schedule", r.sc.ID, "attempt", i+1, "err", err)
		sleepCtx(ctx, ytBackoff(i))
	}
	return err
}

// touch persists the upload progress and renews the lease.
func (r *ytRun) touch(ctx context.Context) error {
	exp := time.Now().Add(r.p.cfg.ClaimLease)
	r.sc.LeaseExpiresAt = &exp
	return r.p.store.SaveScheduleState(ctx, r.sc)
}

// startYouTube uploads the video of a claimed YouTube schedule (resuming a saved session).
//
// Outcomes mirror the TikTok flow: API rejections -> failed; transient trouble before the
// final chunk -> back to pending (the session and offset are kept and resumed); once the
// final chunk is about to be sent init_sent_at is set, and a lost answer to it is
// "unconfirmed" - the final chunk is never re-sent automatically.
func (p *Publisher) startYouTube(ctx context.Context, sc *model.Schedule) error {
	video, err := p.store.VideoByID(ctx, sc.VideoID)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	account, err := p.store.AccountByID(ctx, sc.AccountID)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	if video == nil || account == nil {
		p.finish(sc, video, model.StatusFailed, "Video or YouTube account no longer exists")
		return nil
	}
	if sc.YouTubeVideoID != nil && *sc.YouTubeVideoID != "" {
		p.finish(sc, video, model.StatusPublished, "")
		return nil
	}
	if !p.yt.Enabled() {
		p.finish(sc, video, model.StatusFailed, "YouTube publishing is not configured on this server")
		return nil
	}
	meta := youtube.Metadata{
		Title: deref(sc.YouTubeTitle), Description: deref(sc.YouTubeDescription), Tags: sc.YouTubeTags,
		CategoryID: sc.YouTubeCategoryID, Privacy: deref(sc.YouTubePrivacy), MadeForKids: sc.YouTubeMadeForKids,
	}
	if err := rules.ValidateYouTube(rules.YouTubeMeta{
		Title: meta.Title, Description: meta.Description, Tags: meta.Tags, Privacy: meta.Privacy, CategoryID: meta.CategoryID,
	}); err != nil {
		p.finish(sc, video, model.StatusFailed, err.Error())
		return nil
	}

	r := &ytRun{p: p, sc: sc, video: video, account: account}

	// requeueOrFail gives the schedule back to the queue for a later retry.
	requeueOrFail := func(msg string) error {
		if time.Since(sc.ScheduledAt) >= YouTubeRetryWindow {
			p.finish(sc, video, model.StatusFailed, msg)
			return nil
		}
		slog.Warn("YouTube upload paused, will retry", "schedule", sc.ID, "reason", msg)
		if err := p.store.SaveScheduleState(context.WithoutCancel(ctx), sc); err != nil {
			return err
		}
		return p.store.RequeueSchedule(context.WithoutCancel(ctx), sc.ID, video.ID, &msg)
	}
	// fail handles an error from a request whose outcome is known (not the final chunk).
	fail := func(err error) error {
		switch {
		case errors.Is(err, store.ErrYouTubeWindow), errors.Is(err, store.ErrProjectQuota):
			return p.store.PauseSchedule(ctx, sc.ID, err.Error())
		case errors.Is(err, youtube.ErrInvalidGrant):
			p.finish(sc, video, model.StatusFailed, youTubeReconnect)
		case isTransientYT(err):
			return requeueOrFail("YouTube is temporarily unavailable. Retrying.")
		default:
			if api, ok := youtube.AsAPIError(err); ok {
				if api.HTTPStatus == 401 || api.Reason == "forbidden" || api.Reason == "authError" {
					MarkCannotPost(account, api.UserMessage())
					p.saveAccount(account)
				}
				p.finish(sc, video, model.StatusFailed, api.UserMessage()+" ("+api.Reason+")")
			} else {
				p.finish(sc, video, model.StatusFailed, err.Error())
			}
		}
		return nil
	}

	if r.token, err = p.ValidYouTubeToken(ctx, account); err != nil {
		return fail(err)
	}
	size, ctype, err := p.storage.Stat(ctx, video.MinioObjectKey)
	if errors.Is(err, storage.ErrNotFound) {
		p.finish(sc, video, model.StatusFailed, "The video file no longer exists")
		return nil
	}
	if err != nil {
		return requeueOrFail("Could not read the video file. Retrying.")
	}
	if size <= 0 {
		p.finish(sc, video, model.StatusFailed, "The video file is empty")
		return nil
	}
	r.size = size

	// 1. Resume an existing session (status query first) or open a new one.
	var res *youtube.UploadResult
	if sc.YouTubeSessionURI != nil && *sc.YouTubeSessionURI != "" {
		err := r.idempotent(ctx, func(t string) (e error) {
			res, e = p.yt.QueryStatus(ctx, t, *sc.YouTubeSessionURI, size)
			return e
		})
		switch {
		case errors.Is(err, youtube.ErrSessionGone):
			slog.Warn("YouTube upload session expired, starting over", "schedule", sc.ID)
			sc.YouTubeSessionURI, sc.YouTubeOffset, res = nil, 0, nil
		case err != nil:
			return fail(err)
		}
	}
	if res == nil {
		var uri string
		if err := r.idempotent(ctx, func(t string) (e error) {
			if e = p.store.RecordPublishingAttempt(ctx, sc, account, p.cfg.TikTokActiveCreators); e != nil {
				return e
			}
			uri, e = p.yt.StartSession(ctx, t, meta, size, ctype)
			return e
		}); err != nil {
			return fail(err)
		}
		sc.YouTubeSessionURI, sc.YouTubeOffset = &uri, 0
		res = &youtube.UploadResult{}
		if err := r.touch(ctx); err != nil {
			return err
		}
		slog.Info("YouTube upload session opened", "schedule", sc.ID, "size", size)
	}

	// 2. Send chunks.
	for !res.Done {
		off := res.Offset
		if off >= size || off < 0 {
			// YouTube holds every byte but has not returned the video: outcome unknown.
			p.finish(sc, video, model.StatusUnconfirmed, UnconfirmedYouTube)
			return nil
		}
		n := min(int64(youtube.ChunkSize), size-off)
		final := off+n == size
		if final {
			if allowed, err := p.checkDispatch(ctx, sc); !allowed || err != nil {
				return err
			}
			// Point of no return: from here a lost answer must not trigger a re-send.
			now := time.Now()
			sc.InitSentAt = &now
			if err := r.touch(ctx); err != nil {
				return err
			}
		}
		send := func(t string) (*youtube.UploadResult, error) {
			rc, err := p.storage.Get(ctx, video.MinioObjectKey, off, n)
			if err != nil {
				return nil, err
			}
			defer rc.Close()
			return p.yt.UploadChunk(ctx, t, *sc.YouTubeSessionURI, off, size, rc, n)
		}
		var next *youtube.UploadResult
		var cerr error
		if final {
			cerr = r.call(ctx, func(t string) (e error) { next, e = send(t); return e })
		} else {
			cerr = r.idempotent(ctx, func(t string) (e error) { next, e = send(t); return e })
		}
		if cerr != nil {
			if final {
				if api, ok := youtube.AsAPIError(cerr); ok && !api.Transient() {
					return fail(cerr) // YouTube refused the video: nothing was created
				}
				if errors.Is(cerr, youtube.ErrInvalidGrant) {
					p.finish(sc, video, model.StatusUnconfirmed, UnconfirmedYouTube)
					return nil
				}
				// Outcome unknown. A status query is read-only: if YouTube finished the
				// upload we learn the video id; otherwise never re-send, mark unconfirmed.
				slog.Error("final YouTube chunk outcome unknown", "schedule", sc.ID, "err", cerr)
				qctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
				var q *youtube.UploadResult
				qerr := r.call(qctx, func(t string) (e error) {
					q, e = p.yt.QueryStatus(qctx, t, *sc.YouTubeSessionURI, size)
					return e
				})
				cancel()
				if qerr == nil && q.Done {
					res = q
					break
				}
				p.finish(sc, video, model.StatusUnconfirmed, UnconfirmedYouTube)
				return nil
			}
			if errors.Is(cerr, youtube.ErrSessionGone) {
				sc.YouTubeSessionURI, sc.YouTubeOffset = nil, 0
				return requeueOrFail("YouTube upload session expired. Restarting the upload.")
			}
			if isTransientYT(cerr) {
				// Keep the confirmed offset; the next attempt resumes via a status query.
				_ = r.touch(context.WithoutCancel(ctx))
			}
			return fail(cerr)
		}
		res = next
		if !res.Done {
			sc.YouTubeOffset = res.Offset
			if err := r.touch(ctx); err != nil {
				return err
			}
		}
	}

	// 3. Done.
	id, privacy := res.VideoID, res.Privacy
	sc.YouTubeVideoID, sc.YouTubeOffset = &id, size
	if privacy != "" {
		sc.YouTubePrivacyActual = &privacy
	}
	if err := p.store.SaveScheduleState(context.WithoutCancel(ctx), sc); err != nil {
		if sc.ViaAPI {
			return err
		}
		slog.Error("failed to store YouTube video id", "schedule", sc.ID, "video_id", id, "err", err)
	}
	if sc.ViaAPI {
		// The provider accepted the upload. Keep the reservation until processing is confirmed.
		return nil
	}
	slog.Info("schedule uploaded to YouTube", "schedule", sc.ID, "video_id", id, "privacy", privacy)
	p.finish(sc, video, model.StatusPublished, "")
	return nil
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
