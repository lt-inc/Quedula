// Package publisher implements the TikTok Direct Post flow for scheduled posts.
//
// Lifecycle of a schedule (driven by Worker):
//
//	pending --claim--> publishing --init ok--> publishing (publish_id set) --poll--> published | failed
//	                              \--init rejected--> failed
//	                              \--init outcome unknown--> unconfirmed
//	publishing without publish_id and an expired lease:
//	    init never sent -> pending (safe to retry)
//	    init was sent   -> unconfirmed (never re-sent automatically: it could double-post)
//	publishing with publish_id and no final status within the timeout -> unconfirmed
package publisher

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/crypto"
	"github.com/lt-inc/naebalus/be/internal/ltid"
	"github.com/lt-inc/naebalus/be/internal/media"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/rules"
	"github.com/lt-inc/naebalus/be/internal/storage"
	"github.com/lt-inc/naebalus/be/internal/store"
	"github.com/lt-inc/naebalus/be/internal/tiktok"
	"github.com/lt-inc/naebalus/be/internal/youtube"
)

// TransientRetryWindow: if creator_info keeps failing transiently, give up this long
// after the scheduled time.
const TransientRetryWindow = time.Hour

const (
	UnconfirmedLostResponse = "Quedula did not receive TikTok's answer for this post. It may or may not have been " +
		"published - check your TikTok profile before scheduling it again."
	UnconfirmedTimeout = "TikTok has not confirmed this post yet. Check your TikTok profile; " +
		"processing can take a while."
)

type Config struct {
	TokenRefreshBuffer   time.Duration
	MediaPublicBaseURL   string
	MediaURLTTL          time.Duration
	StatusTimeout        time.Duration
	ClaimLease           time.Duration
	BatchSize            int
	TikTokActiveCreators int
}

type Publisher struct {
	cfg     Config
	store   *store.Store
	tiktok  *tiktok.Client
	yt      *youtube.Client
	ltid    *ltid.Client
	box     *crypto.Box
	storage *storage.Storage

	// OnFinish, if set, is called with the final status of every schedule.
	OnFinish func(status string)
}

func New(cfg Config, st *store.Store, tt *tiktok.Client, box *crypto.Box, sto *storage.Storage) *Publisher {
	return &Publisher{cfg: cfg, store: st, tiktok: tt, box: box, storage: sto}
}

// MediaURL is the public link TikTok pulls the file from.
func (p *Publisher) MediaURL(token string) string {
	base := p.cfg.MediaPublicBaseURL
	if !strings.HasSuffix(base, "/") {
		base += "/"
	}
	return base + token
}

// ScheduleCaption is the caption sent to TikTok: the snapshot confirmed by the user,
// or (legacy rows) built from the video metadata.
func ScheduleCaption(s *model.Schedule, v *model.Video) (string, error) {
	if s.Caption != nil {
		return rules.NormalizeCaption(*s.Caption)
	}
	return rules.NormalizeCaption(rules.BuildCaption(&v.Title, v.Description, v.Hashtags))
}

// RecoveryAction says what to do with a "publishing" schedule whose lease expired and
// that has no publish_id.
func RecoveryAction(s *model.Schedule) string {
	// YouTube: init_sent_at is set right before the final chunk; a finished upload
	// (video id known) must never be uploaded again either.
	if s.InitSentAt != nil || (s.YouTubeVideoID != nil && *s.YouTubeVideoID != "") {
		return "unconfirmed"
	}
	return "retry"
}

// StatusTimedOut reports whether TikTok has been processing the post for too long.
func StatusTimedOut(s *model.Schedule, now time.Time, timeout time.Duration) bool {
	started := s.InitSentAt
	if started == nil {
		started = s.PublishStartedAt
	}
	if started == nil {
		return false
	}
	return now.Sub(*started) > timeout
}

func randomToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// probeDuration streams the video to a temp file and reads its duration with ffprobe.
func (p *Publisher) probeDuration(ctx context.Context, key string, scheduleID uuid.UUID) (int, bool) {
	path, err := storage.TempFile("naeb-probe-*.video")
	if err != nil {
		slog.Error("temp file", "err", err)
		return 0, false
	}
	defer os.Remove(path)
	if err := p.storage.DownloadToFile(ctx, key, path); err != nil {
		slog.Error("failed to download video for probing", "schedule", scheduleID, "err", err)
		return 0, false
	}
	sec, err := media.ProbeDuration(ctx, path)
	if err != nil {
		slog.Warn("failed to probe video duration", "schedule", scheduleID, "err", err)
		return 0, false
	}
	return sec, true
}

// finish records a terminal status. It uses a detached context so that the outcome is
// stored even when the worker is shutting down.
func (p *Publisher) finish(sc *model.Schedule, video *model.Video, status string, message string) {
	if status == model.StatusPublished {
		slog.Info("schedule published", "schedule", sc.ID)
	} else {
		slog.Warn("schedule finished", "schedule", sc.ID, "status", status, "reason", message)
	}
	now := time.Now()
	sc.Status = status
	if message != "" {
		if len(message) > 4096 {
			message = message[:4096]
		}
		sc.ErrorMessage = &message
	} else {
		sc.ErrorMessage = nil
	}
	sc.LeaseExpiresAt = nil
	sc.MediaTokenExpiresAt = &now // media link no longer needed
	if status == model.StatusPublished {
		sc.PublishedAt = &now
	}
	var videoID *uuid.UUID
	if video != nil {
		videoID = &video.ID
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(context.Background()), 15*time.Second)
	defer cancel()
	if err := p.store.FinishSchedule(ctx, sc, videoID); err != nil {
		slog.Error("failed to store final status", "schedule", sc.ID, "status", status, "err", err)
		return
	}
	if p.OnFinish != nil {
		p.OnFinish(status)
	}
}

// StartPublish sends the Direct Post init request for a schedule already claimed by
// the worker.
func (p *Publisher) StartPublish(ctx context.Context, id uuid.UUID) error {
	sc, err := p.store.ScheduleByID(ctx, id)
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if sc.Status != model.StatusPublishing || (sc.TikTokPublishID != nil && *sc.TikTokPublishID != "") {
		return nil
	}
	if allowed, err := p.checkDispatch(ctx, sc); !allowed || err != nil {
		return err
	}
	if sc.Platform == model.PlatformYouTube {
		return p.startYouTube(ctx, sc)
	}
	ctx, cancelStep := context.WithTimeout(ctx, perScheduleTimeout)
	defer cancelStep()
	video, err := p.store.VideoByID(ctx, sc.VideoID)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	account, err := p.store.AccountByID(ctx, sc.AccountID)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	if video == nil || account == nil {
		p.finish(sc, video, model.StatusFailed, "Video or TikTok account no longer exists")
		return nil
	}

	// 1. Fresh token + creator_info right before posting.
	sync := p.SyncCreatorInfo(ctx, account)
	if !sync.OK() {
		if sync.Transient && time.Since(sc.ScheduledAt) < TransientRetryWindow {
			// Give it back to the queue; the next tick retries.
			msg := sync.Error
			return p.store.RequeueSchedule(ctx, sc.ID, video.ID, &msg)
		}
		p.finish(sc, video, model.StatusFailed, sync.Error)
		return nil
	}

	// 2. Validate settings against what TikTok allows right now.
	if video.DurationSec == nil {
		if sec, ok := p.probeDuration(ctx, video.MinioObjectKey, sc.ID); ok {
			video.DurationSec = &sec
			if err := p.store.SaveVideoDuration(ctx, video.ID, sec); err != nil {
				slog.Warn("failed to store probed duration", "video", video.ID, "err", err)
			}
		}
	}
	constraints := rules.FromCreatorInfo(sync.Info)
	disableComment := sc.DisableComments || constraints.CommentDisabled
	disableDuet := sc.DisableDuet || constraints.DuetDisabled
	disableStitch := sc.DisableStitch || constraints.StitchDisabled
	if err := rules.ValidatePostSettings(constraints, rules.PostSettings{
		PrivacyLevel:     sc.PrivacyLevel,
		DisableComment:   disableComment,
		DisableDuet:      disableDuet,
		DisableStitch:    disableStitch,
		BrandContent:     sc.BrandContentToggle,
		VideoDurationSec: video.DurationSec,
	}); err != nil {
		p.finish(sc, video, model.StatusFailed, err.Error())
		return nil
	}
	caption, err := ScheduleCaption(sc, video)
	if err != nil {
		p.finish(sc, video, model.StatusFailed, err.Error())
		return nil
	}

	// 3. Public media link that TikTok pulls the file from.
	token, err := randomToken()
	if err != nil {
		return err
	}
	now := time.Now()
	expires := now.Add(p.cfg.MediaURLTTL)
	sc.MediaToken = &token
	sc.MediaTokenExpiresAt = &expires

	if allowed, err := p.checkDispatch(ctx, sc); !allowed || err != nil {
		return err
	}
	if err := p.store.RecordPublishingAttempt(ctx, sc, account, p.cfg.TikTokActiveCreators); err != nil {
		if errors.Is(err, store.ErrTikTokWindow) || errors.Is(err, store.ErrCreatorCap) {
			return p.store.PauseSchedule(ctx, sc.ID, err.Error())
		}
		return err
	}
	// 4. Record that init is about to be sent (see RecoveryAction), then send it.
	sc.InitSentAt = &now
	sc.ErrorMessage = nil
	if err := p.store.SaveScheduleState(ctx, sc); err != nil {
		return err
	}

	publishID, err := p.tiktok.InitPublish(ctx, sync.AccessToken, tiktok.PostInfo{
		Title:              caption,
		PrivacyLevel:       sc.PrivacyLevel,
		DisableComment:     disableComment,
		DisableDuet:        disableDuet,
		DisableStitch:      disableStitch,
		BrandContentToggle: sc.BrandContentToggle,
		BrandOrganicToggle: sc.BrandOrganicToggle,
	}, p.MediaURL(token))
	if err != nil {
		if apiErr, ok := tiktok.AsAPIError(err); ok {
			// TikTok answered with an error: nothing was created.
			if apiErr.PostingBlocked() || apiErr.AuthError() {
				MarkCannotPost(account, apiErr.UserMessage())
				p.saveAccount(account)
			}
			p.finish(sc, video, model.StatusFailed, apiErr.UserMessage()+" ("+apiErr.Code+")")
			return nil
		}
		// Timeout / connection loss: TikTok may have accepted the post.
		slog.Error("init_publish outcome unknown", "schedule", sc.ID, "err", err)
		p.finish(sc, video, model.StatusUnconfirmed, UnconfirmedLostResponse)
		return nil
	}
	if publishID == "" {
		p.finish(sc, video, model.StatusUnconfirmed, UnconfirmedLostResponse)
		return nil
	}
	sc.TikTokPublishID = &publishID
	sc.LeaseExpiresAt = nil
	if err := p.store.SaveScheduleState(context.WithoutCancel(ctx), sc); err != nil {
		return err
	}
	slog.Info("schedule sent to TikTok", "schedule", sc.ID, "publish_id", publishID)
	return nil
}

// PollPublish checks the TikTok status of a schedule that has a publish_id.
func (p *Publisher) PollPublish(ctx context.Context, id uuid.UUID) error {
	sc, err := p.store.ScheduleByID(ctx, id)
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if sc.Status == model.StatusPublishing && sc.ViaAPI && sc.Platform == model.PlatformYouTube && sc.YouTubeVideoID != nil && *sc.YouTubeVideoID != "" {
		return p.pollYouTube(ctx, sc)
	}
	if sc.Status != model.StatusPublishing || sc.TikTokPublishID == nil || *sc.TikTokPublishID == "" {
		return nil
	}
	video, err := p.store.VideoByID(ctx, sc.VideoID)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	account, err := p.store.AccountByID(ctx, sc.AccountID)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	now := time.Now()
	if account == nil {
		p.finish(sc, video, model.StatusUnconfirmed, UnconfirmedTimeout)
		return nil
	}

	token, err := p.ValidAccessToken(ctx, account)
	var st *tiktok.PublishStatus
	if err == nil {
		st, err = p.tiktok.CheckPublishStatus(ctx, token, *sc.TikTokPublishID)
	}
	if err != nil {
		slog.Warn("status check failed", "schedule", sc.ID, "err", err)
		if StatusTimedOut(sc, now, p.cfg.StatusTimeout) {
			p.finish(sc, video, model.StatusUnconfirmed, UnconfirmedTimeout)
		}
		return nil
	}

	switch {
	case st.Status == tiktok.StatusComplete:
		p.finish(sc, video, model.StatusPublished, "")
	case tiktok.IsFailedStatus(st.Status):
		reason := st.FailReason
		if reason == "" {
			reason = "unknown"
		}
		p.finish(sc, video, model.StatusFailed, "TikTok publish failed: "+reason)
	case StatusTimedOut(sc, now, p.cfg.StatusTimeout):
		p.finish(sc, video, model.StatusUnconfirmed, UnconfirmedTimeout)
	}
	// else: still processing (PROCESSING_DOWNLOAD / PROCESSING_UPLOAD / SEND_TO_USER_INBOX)
	return nil
}
