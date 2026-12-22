package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/rules"
	"github.com/lt-inc/naebalus/be/internal/store"
	"github.com/lt-inc/naebalus/be/internal/youtube"
)

var validPrivacyLevels = map[string]bool{
	"PUBLIC_TO_EVERYONE":    true,
	"MUTUAL_FOLLOW_FRIENDS": true,
	"FOLLOWER_OF_CREATOR":   true,
	"SELF_ONLY":             true,
}

const errBrandedPrivate = "Branded content visibility cannot be set to private."

type scheduleCreateReq struct {
	VideoID            *uuid.UUID `json:"video_id"`
	AccountID          *uuid.UUID `json:"account_id"`
	ScheduledAt        *flexTime  `json:"scheduled_at"`
	Caption            *string    `json:"caption"` // exact text the user saw and confirmed
	PrivacyLevel       *string    `json:"privacy_level"`
	DisableComments    *bool      `json:"disable_comments"`
	DisableDuet        *bool      `json:"disable_duet"`
	DisableStitch      *bool      `json:"disable_stitch"`
	BrandContentToggle *bool      `json:"brand_content_toggle"`
	BrandOrganicToggle *bool      `json:"brand_organic_toggle"`

	// YouTube-only (account platform youtube)
	YouTubeTitle       *string   `json:"youtube_title"`
	YouTubeDescription *string   `json:"youtube_description"`
	YouTubeTags        *[]string `json:"youtube_tags"`
	YouTubePrivacy     *string   `json:"youtube_privacy"` // public | unlisted | private
	YouTubeMadeForKids *bool     `json:"youtube_made_for_kids"`
	YouTubeCategoryID  *string   `json:"youtube_category_id"`
}

type schedulePatchReq struct {
	ScheduledAt        *flexTime `json:"scheduled_at"`
	Caption            *string   `json:"caption"`
	PrivacyLevel       *string   `json:"privacy_level"`
	DisableComments    *bool     `json:"disable_comments"`
	DisableDuet        *bool     `json:"disable_duet"`
	DisableStitch      *bool     `json:"disable_stitch"`
	BrandContentToggle *bool     `json:"brand_content_toggle"`
	BrandOrganicToggle *bool     `json:"brand_organic_toggle"`

	// YouTube-only (account platform youtube)
	YouTubeTitle       *string   `json:"youtube_title"`
	YouTubeDescription *string   `json:"youtube_description"`
	YouTubeTags        *[]string `json:"youtube_tags"`
	YouTubePrivacy     *string   `json:"youtube_privacy"` // public | unlisted | private
	YouTubeMadeForKids *bool     `json:"youtube_made_for_kids"`
	YouTubeCategoryID  *string   `json:"youtube_category_id"`
}

type scheduleOut struct {
	ID                 uuid.UUID  `json:"id"`
	VideoID            uuid.UUID  `json:"video_id"`
	AccountID          uuid.UUID  `json:"account_id"`
	VideoTitle         string     `json:"video_title"`
	AccountUsername    string     `json:"account_username"`
	ScheduledAt        time.Time  `json:"scheduled_at"`
	Caption            *string    `json:"caption"`
	PrivacyLevel       string     `json:"privacy_level"`
	DisableComments    bool       `json:"disable_comments"`
	DisableDuet        bool       `json:"disable_duet"`
	DisableStitch      bool       `json:"disable_stitch"`
	BrandContentToggle bool       `json:"brand_content_toggle"`
	BrandOrganicToggle bool       `json:"brand_organic_toggle"`
	Status             string     `json:"status"`
	TikTokPublishID    *string    `json:"tiktok_publish_id"`
	ErrorMessage       *string    `json:"error_message"`
	PublishedAt        *time.Time `json:"published_at"`
	CreatedAt          time.Time  `json:"created_at"`

	Platform             string   `json:"platform"` // tiktok | youtube
	YouTubeTitle         *string  `json:"youtube_title"`
	YouTubeDescription   *string  `json:"youtube_description"`
	YouTubeTags          []string `json:"youtube_tags"`
	YouTubePrivacy       *string  `json:"youtube_privacy"`
	YouTubeMadeForKids   bool     `json:"youtube_made_for_kids"`
	YouTubeCategoryID    *string  `json:"youtube_category_id"`
	YouTubeVideoID       *string  `json:"youtube_video_id"`
	YouTubeURL           *string  `json:"youtube_url"`
	YouTubePrivacyActual *string  `json:"youtube_privacy_actual"` // privacy YouTube reported after upload
}

// youtubeURL is the watch URL of a published YouTube schedule.
func youtubeURL(id *string) *string {
	if id == nil || *id == "" {
		return nil
	}
	u := youtube.VideoURL(*id)
	return &u
}

func toScheduleOut(v *model.ScheduleView) scheduleOut {
	platform := v.Platform
	if platform == "" {
		platform = model.PlatformTikTok
	}
	out := scheduleOut{
		ID: v.ID, VideoID: v.VideoID, AccountID: v.AccountID, VideoTitle: v.VideoTitle,
		AccountUsername: v.AccountUsername, ScheduledAt: v.ScheduledAt, Caption: v.Caption,
		PrivacyLevel: v.PrivacyLevel, DisableComments: v.DisableComments, DisableDuet: v.DisableDuet,
		DisableStitch: v.DisableStitch, BrandContentToggle: v.BrandContentToggle,
		BrandOrganicToggle: v.BrandOrganicToggle, Status: v.Status, TikTokPublishID: v.TikTokPublishID,
		ErrorMessage: v.ErrorMessage, PublishedAt: v.PublishedAt, CreatedAt: v.CreatedAt,
		Platform: platform,
	}
	if platform == model.PlatformYouTube {
		cat := v.YouTubeCategoryID
		out.YouTubeTitle, out.YouTubeDescription, out.YouTubeTags = v.YouTubeTitle, v.YouTubeDescription, v.YouTubeTags
		out.YouTubePrivacy, out.YouTubeMadeForKids, out.YouTubeCategoryID = v.YouTubePrivacy, v.YouTubeMadeForKids, &cat
		out.YouTubeVideoID, out.YouTubeURL, out.YouTubePrivacyActual = v.YouTubeVideoID, youtubeURL(v.YouTubeVideoID), v.YouTubePrivacyActual
	}
	return out
}

type scheduleStatusOut struct {
	ID                   uuid.UUID  `json:"id"`
	Status               string     `json:"status"`
	TikTokPublishID      *string    `json:"tiktok_publish_id"`
	ErrorMessage         *string    `json:"error_message"`
	PublishedAt          *time.Time `json:"published_at"`
	Platform             string     `json:"platform"`
	YouTubeVideoID       *string    `json:"youtube_video_id"`
	YouTubeURL           *string    `json:"youtube_url"`
	YouTubePrivacyActual *string    `json:"youtube_privacy_actual"`
}

func ensureRescheduleInFuture(t, now time.Time) error {
	if !t.After(now) {
		return unprocessable("Choose a publish time in the future.")
	}
	return nil
}

func checkPrivacy(p string) error {
	if !validPrivacyLevels[p] {
		return unprocessable("Invalid privacy_level: " + p)
	}
	return nil
}

func normalizeCaptionField(c string) (string, error) {
	n, err := rules.NormalizeCaption(c)
	if err != nil {
		return "", unprocessable(err.Error())
	}
	return n, nil
}

// checkCreatorNow re-queries creator_info at the moment the user confirms the post.
func (s *Server) checkCreatorNow(ctx context.Context, a *model.TikTokAccount) (rules.CreatorConstraints, error) {
	sync := s.pub.SyncCreatorInfo(ctx, a)
	if !sync.OK() {
		msg := sync.Error
		if msg == "" {
			msg = "This creator cannot post right now. Try again later."
		}
		return rules.CreatorConstraints{}, unprocessable(msg)
	}
	return rules.FromCreatorInfo(sync.Info), nil
}

func validatePost(c rules.CreatorConstraints, sc *model.Schedule, v *model.Video) error {
	if err := rules.ValidatePostSettings(c, rules.PostSettings{
		PrivacyLevel:     sc.PrivacyLevel,
		DisableComment:   sc.DisableComments,
		DisableDuet:      sc.DisableDuet,
		DisableStitch:    sc.DisableStitch,
		BrandContent:     sc.BrandContentToggle,
		VideoDurationSec: v.DurationSec,
	}); err != nil {
		return unprocessable(err.Error())
	}
	return nil
}

func derefBool(p *bool, def bool) bool {
	if p == nil {
		return def
	}
	return *p
}

func (s *Server) createSchedule(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var body scheduleCreateReq
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	switch {
	case body.VideoID == nil:
		return unprocessable("video_id is required")
	case body.AccountID == nil:
		return unprocessable("account_id is required")
	case body.ScheduledAt == nil && r.URL.Path != "/internal/terex/schedules":
		return unprocessable("scheduled_at is required")
	}
	if account, err := s.ownedAccount(r.Context(), *body.AccountID, u); err != nil {
		return err
	} else if account.Platform == model.PlatformYouTube {
		if r.URL.Path == "/internal/terex/schedules" {
			return unprocessable("TikTok account required")
		}
		return s.createYouTubeSchedule(w, r, u, &body, account)
	}
	if body.hasYouTubeFields() {
		return unprocessable("youtube_* fields are only valid for YouTube accounts")
	}
	switch {
	case body.Caption == nil:
		return unprocessable("caption is required")
	case body.PrivacyLevel == nil:
		return unprocessable("privacy_level is required")
	}
	if err := checkPrivacy(*body.PrivacyLevel); err != nil {
		return err
	}
	caption, err := normalizeCaptionField(*body.Caption)
	if err != nil {
		return err
	}
	if body.ScheduledAt == nil {
		body.ScheduledAt = &flexTime{time.Now().UTC().Add(30 * time.Second)}
	}
	sc := &model.Schedule{
		UserID: u.ID, VideoID: *body.VideoID, AccountID: *body.AccountID,
		ScheduledAt: body.ScheduledAt.Time, Caption: &caption, PrivacyLevel: *body.PrivacyLevel,
		DisableComments:    derefBool(body.DisableComments, true),
		DisableDuet:        derefBool(body.DisableDuet, true),
		DisableStitch:      derefBool(body.DisableStitch, true),
		BrandContentToggle: derefBool(body.BrandContentToggle, false),
		BrandOrganicToggle: derefBool(body.BrandOrganicToggle, false),
	}
	if sc.BrandContentToggle && sc.PrivacyLevel == "SELF_ONLY" {
		return unprocessable(errBrandedPrivate)
	}

	ctx := r.Context()
	video, err := s.ownedVideo(ctx, sc.VideoID, u)
	if err != nil {
		return err
	}
	account, err := s.ownedAccount(ctx, sc.AccountID, u)
	if err != nil {
		return err
	}
	constraints, err := s.checkCreatorNow(ctx, account)
	if err != nil {
		return err
	}
	if err := validatePost(constraints, sc, video); err != nil {
		return err
	}

	return s.saveNewSchedule(w, r, sc)
}

func (s *Server) listSchedules(w http.ResponseWriter, r *http.Request, u *model.User) error {
	q := r.URL.Query()
	_, public := publicPublishingRequest(r)
	f := store.ScheduleFilter{UserID: u.ID, APIOnly: public}
	parse := func(name string) (*time.Time, error) {
		raw := q.Get(name)
		if raw == "" {
			return nil, nil
		}
		t, err := parseFlexTime(raw)
		if err != nil {
			return nil, unprocessable("Invalid " + name)
		}
		return &t, nil
	}
	var err error
	if f.Start, err = parse("start"); err != nil {
		return err
	}
	if f.End, err = parse("end"); err != nil {
		return err
	}
	if f.Start != nil && f.End != nil && !f.End.After(*f.Start) {
		return unprocessable("'end' must be after 'start'")
	}
	if raw := q.Get("account_id"); raw != "" {
		id, perr := uuid.Parse(raw)
		if perr != nil {
			return unprocessable("Invalid account_id")
		}
		f.AccountID = &id
	}
	views, err := s.store.ListScheduleViews(r.Context(), f)
	if err != nil {
		return err
	}
	out := make([]scheduleOut, 0, len(views))
	for _, v := range views {
		out = append(out, toScheduleOut(v))
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// scheduleWithVideo loads a schedule the user owns together with its (owned) video.
func (s *Server) scheduleWithVideo(ctx context.Context, id uuid.UUID, u *model.User) (*model.Schedule, *model.Video, error) {
	sc, err := s.store.ScheduleByID(ctx, id)
	if err != nil {
		return nil, nil, notFoundOr(err, http.StatusNotFound, "Schedule not found")
	}
	if sc.UserID != u.ID {
		return nil, nil, httpErr(http.StatusForbidden, "Forbidden")
	}
	video, err := s.store.ScheduleVideo(ctx, sc.VideoID)
	if errors.Is(err, store.ErrNotFound) || (err == nil && video.UserID != u.ID) {
		return nil, nil, httpErr(http.StatusForbidden, "Forbidden")
	}
	if err != nil {
		return nil, nil, err
	}
	return sc, video, nil
}

func (s *Server) updateSchedule(w http.ResponseWriter, r *http.Request, u *model.User) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var body schedulePatchReq
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	var caption *string
	if body.Caption != nil {
		c, err := normalizeCaptionField(*body.Caption)
		if err != nil {
			return err
		}
		caption = &c
	}

	ctx := r.Context()
	sc, video, err := s.scheduleWithVideo(ctx, id, u)
	if err != nil {
		return err
	}
	if _, public := publicPublishingRequest(r); public && !sc.ViaAPI {
		return httpErr(http.StatusNotFound, "Schedule not found")
	}
	account, err := s.store.AccountByID(ctx, sc.AccountID)
	if errors.Is(err, store.ErrNotFound) || (err == nil && account.UserID != u.ID) {
		return httpErr(http.StatusForbidden, "Forbidden")
	}
	if err != nil {
		return err
	}
	if sc.Status != model.StatusPending {
		return httpErr(http.StatusConflict, "Cannot modify schedule in status '"+sc.Status+"'")
	}
	if body.ScheduledAt != nil && !body.ScheduledAt.Time.Equal(sc.ScheduledAt) {
		if err := ensureRescheduleInFuture(body.ScheduledAt.Time, time.Now()); err != nil {
			return err
		}
	}

	if account.Platform == model.PlatformYouTube {
		return s.updateYouTubeSchedule(w, r, sc, video, account, &body)
	}
	if body.hasYouTubeFields() {
		return unprocessable("youtube_* fields are only valid for YouTube accounts")
	}
	if body.PrivacyLevel != nil {
		if err := checkPrivacy(*body.PrivacyLevel); err != nil {
			return err
		}
	}

	// Merge: null/absent fields keep their current value.
	updated := *sc
	if body.ScheduledAt != nil {
		updated.ScheduledAt = body.ScheduledAt.Time
	}
	if caption != nil {
		updated.Caption = caption
	}
	if body.PrivacyLevel != nil {
		updated.PrivacyLevel = *body.PrivacyLevel
	}
	updated.DisableComments = derefBool(body.DisableComments, updated.DisableComments)
	updated.DisableDuet = derefBool(body.DisableDuet, updated.DisableDuet)
	updated.DisableStitch = derefBool(body.DisableStitch, updated.DisableStitch)
	updated.BrandContentToggle = derefBool(body.BrandContentToggle, updated.BrandContentToggle)
	updated.BrandOrganicToggle = derefBool(body.BrandOrganicToggle, updated.BrandOrganicToggle)
	if updated.BrandContentToggle && updated.PrivacyLevel == "SELF_ONLY" {
		return unprocessable(errBrandedPrivate)
	}

	constraints, err := s.checkCreatorNow(ctx, account)
	if err != nil {
		return err
	}
	if err := validatePost(constraints, &updated, video); err != nil {
		return err
	}

	if err := s.amendSchedule(r, &updated, false); errors.Is(err, store.ErrNotFound) {
		// The worker claimed it between the check and the update.
		return httpErr(http.StatusConflict, "Cannot modify schedule in status 'publishing'")
	} else if err != nil {
		return err
	}
	view, err := s.store.ScheduleView(ctx, id)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, toScheduleOut(view))
	return nil
}

func (s *Server) cancelSchedule(w http.ResponseWriter, r *http.Request, u *model.User) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	sc, video, err := s.scheduleWithVideo(r.Context(), id, u)
	if err != nil {
		return err
	}
	if _, public := publicPublishingRequest(r); public && !sc.ViaAPI {
		return httpErr(http.StatusNotFound, "Schedule not found")
	}
	if sc.ViaAPI {
		if err := s.store.CancelAPISchedule(r.Context(), sc.ID); err != nil {
			return notFoundOr(err, http.StatusConflict, "Only unsubmitted schedules can be cancelled")
		}
		w.WriteHeader(http.StatusNoContent)
		return nil
	}
	if sc.Status == model.StatusPublishing || sc.Status == model.StatusPublished {
		return httpErr(http.StatusConflict, "Cannot cancel schedule in status '"+sc.Status+"'")
	}
	if err := s.store.DeleteSchedule(r.Context(), sc.ID, video.ID); errors.Is(err, store.ErrNotFound) {
		return httpErr(http.StatusConflict, "Cannot cancel schedule in status 'publishing'")
	} else if err != nil {
		return err
	}
	slog.Info("cancelled schedule", "schedule", id)
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Server) scheduleStatus(w http.ResponseWriter, r *http.Request, u *model.User) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	sc, _, err := s.scheduleWithVideo(r.Context(), id, u)
	if err != nil {
		return err
	}
	if _, public := publicPublishingRequest(r); public && !sc.ViaAPI {
		return httpErr(http.StatusNotFound, "Schedule not found")
	}
	writeJSON(w, http.StatusOK, scheduleStatusOut{
		ID: sc.ID, Status: sc.Status, TikTokPublishID: sc.TikTokPublishID,
		ErrorMessage: sc.ErrorMessage, PublishedAt: sc.PublishedAt,
		Platform: platformOf(sc.Platform), YouTubeVideoID: sc.YouTubeVideoID, YouTubeURL: youtubeURL(sc.YouTubeVideoID), YouTubePrivacyActual: sc.YouTubePrivacyActual,
	})
	return nil
}
