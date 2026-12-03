package api

import (
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/rules"
	"github.com/lt-inc/naebalus/be/internal/store"
)

func platformOf(p string) string {
	if p == "" {
		return model.PlatformTikTok
	}
	return p
}

func (b *scheduleCreateReq) hasYouTubeFields() bool {
	return b.YouTubeTitle != nil || b.YouTubeDescription != nil || b.YouTubeTags != nil ||
		b.YouTubePrivacy != nil || b.YouTubeMadeForKids != nil || b.YouTubeCategoryID != nil
}

func (b *schedulePatchReq) hasYouTubeFields() bool {
	return b.YouTubeTitle != nil || b.YouTubeDescription != nil || b.YouTubeTags != nil ||
		b.YouTubePrivacy != nil || b.YouTubeMadeForKids != nil || b.YouTubeCategoryID != nil
}

// truncateRunes cuts s to at most n characters.
func truncateRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

// checkYouTubeAccount rejects accounts that cannot publish right now.
func (s *Server) checkYouTubeAccount(a *model.TikTokAccount) error {
	if !s.yt.Enabled() {
		return unprocessable("YouTube publishing is not configured on this server.")
	}
	if !a.CanPost {
		msg := "This YouTube channel cannot post right now. Reconnect it and try again."
		if a.CanPostReason != nil && *a.CanPostReason != "" {
			msg = *a.CanPostReason
		}
		return unprocessable(msg)
	}
	return nil
}

func validateYouTubeSchedule(sc *model.Schedule) error {
	sc.YouTubeTags = rules.NormalizeYouTubeTags(sc.YouTubeTags)
	if err := rules.ValidateYouTube(rules.YouTubeMeta{
		Title: derefStr(sc.YouTubeTitle), Description: derefStr(sc.YouTubeDescription), Tags: sc.YouTubeTags,
		Privacy: derefStr(sc.YouTubePrivacy), CategoryID: sc.YouTubeCategoryID,
	}); err != nil {
		return unprocessable(err.Error())
	}
	return nil
}

func derefStr(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func (s *Server) createYouTubeSchedule(w http.ResponseWriter, r *http.Request, u *model.User,
	body *scheduleCreateReq, account *model.TikTokAccount) error {

	if body.YouTubePrivacy == nil {
		return unprocessable("youtube_privacy is required")
	}
	if err := s.checkYouTubeAccount(account); err != nil {
		return err
	}
	ctx := r.Context()
	video, err := s.ownedVideo(ctx, *body.VideoID, u)
	if err != nil {
		return err
	}
	if video.Status == model.StatusPublishing || video.Status == model.StatusPublished {
		return httpErr(http.StatusConflict, "Video is already in status '"+video.Status+"'")
	}
	title := truncateRunes(strings.TrimSpace(video.Title), rules.YouTubeMaxTitleChars)
	if body.YouTubeTitle != nil {
		title = *body.YouTubeTitle
	}
	desc := derefStr(video.Description)
	if body.YouTubeDescription != nil {
		desc = *body.YouTubeDescription
	}
	sc := &model.Schedule{
		Platform: model.PlatformYouTube, UserID: u.ID, VideoID: video.ID, AccountID: account.ID,
		ScheduledAt: body.ScheduledAt.Time, PrivacyLevel: "PUBLIC_TO_EVERYONE",
		YouTubeTitle: &title, YouTubeDescription: &desc, YouTubePrivacy: body.YouTubePrivacy,
		YouTubeMadeForKids: derefBool(body.YouTubeMadeForKids, false), YouTubeCategoryID: "22",
	}
	if body.YouTubeTags != nil {
		sc.YouTubeTags = *body.YouTubeTags
	}
	if body.YouTubeCategoryID != nil && *body.YouTubeCategoryID != "" {
		sc.YouTubeCategoryID = *body.YouTubeCategoryID
	}
	if err := validateYouTubeSchedule(sc); err != nil {
		return err
	}
	if err := s.store.CreateSchedule(ctx, sc); err != nil {
		return err
	}
	slog.Info("created YouTube schedule", "schedule", sc.ID, "video", sc.VideoID)
	view, err := s.store.ScheduleView(ctx, sc.ID)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, toScheduleOut(view))
	return nil
}

func (s *Server) updateYouTubeSchedule(w http.ResponseWriter, r *http.Request, sc *model.Schedule,
	video *model.Video, account *model.TikTokAccount, body *schedulePatchReq) error {

	if err := s.checkYouTubeAccount(account); err != nil {
		return err
	}
	// Merge: null/absent fields keep their current value.
	updated := *sc
	if body.ScheduledAt != nil {
		updated.ScheduledAt = body.ScheduledAt.Time
	}
	if body.YouTubeTitle != nil {
		updated.YouTubeTitle = body.YouTubeTitle
	}
	if body.YouTubeDescription != nil {
		updated.YouTubeDescription = body.YouTubeDescription
	}
	if body.YouTubeTags != nil {
		updated.YouTubeTags = *body.YouTubeTags
	}
	if body.YouTubePrivacy != nil {
		updated.YouTubePrivacy = body.YouTubePrivacy
	}
	updated.YouTubeMadeForKids = derefBool(body.YouTubeMadeForKids, updated.YouTubeMadeForKids)
	if body.YouTubeCategoryID != nil && *body.YouTubeCategoryID != "" {
		updated.YouTubeCategoryID = *body.YouTubeCategoryID
	}
	if err := validateYouTubeSchedule(&updated); err != nil {
		return err
	}
	ctx := r.Context()
	if err := s.store.UpdatePendingSchedule(ctx, &updated); errors.Is(err, store.ErrNotFound) {
		return httpErr(http.StatusConflict, "Cannot modify schedule in status 'publishing'")
	} else if err != nil {
		return err
	}
	view, err := s.store.ScheduleView(ctx, sc.ID)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, toScheduleOut(view))
	return nil
}
