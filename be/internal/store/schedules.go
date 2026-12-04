package store

import (
	"context"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/lt-inc/naebalus/be/internal/model"
)

const scheduleCols = `s.id, s.video_id, s.account_id, s.user_id, s.scheduled_at, s.privacy_level,
	s.disable_comments, s.disable_duet, s.disable_stitch, s.brand_content_toggle, s.brand_organic_toggle,
	s.caption, s.status, s.lease_expires_at, s.publish_started_at, s.init_sent_at, s.media_token,
	s.media_token_expires_at, s.tiktok_publish_id, s.error_message, s.published_at, s.created_at,
	s.platform, s.youtube_title, s.youtube_description, s.youtube_tags, s.youtube_privacy,
	s.youtube_made_for_kids, s.youtube_category_id, s.youtube_video_id, s.youtube_session_uri,
	s.youtube_offset, s.youtube_privacy_actual, s.product_version, s.via_api`

func scanSchedule(row interface{ Scan(...any) error }, extra ...any) (*model.Schedule, error) {
	var s model.Schedule
	dest := []any{&s.ID, &s.VideoID, &s.AccountID, &s.UserID, &s.ScheduledAt, &s.PrivacyLevel,
		&s.DisableComments, &s.DisableDuet, &s.DisableStitch, &s.BrandContentToggle, &s.BrandOrganicToggle,
		&s.Caption, &s.Status, &s.LeaseExpiresAt, &s.PublishStartedAt, &s.InitSentAt, &s.MediaToken,
		&s.MediaTokenExpiresAt, &s.TikTokPublishID, &s.ErrorMessage, &s.PublishedAt, &s.CreatedAt,
		&s.Platform, &s.YouTubeTitle, &s.YouTubeDescription, &s.YouTubeTags, &s.YouTubePrivacy,
		&s.YouTubeMadeForKids, &s.YouTubeCategoryID, &s.YouTubeVideoID, &s.YouTubeSessionURI,
		&s.YouTubeOffset, &s.YouTubePrivacyActual, &s.ProductVersion, &s.ViaAPI}
	if err := row.Scan(append(dest, extra...)...); err != nil {
		return nil, mapErr(err)
	}
	if s.YouTubeTags == nil {
		s.YouTubeTags = []string{}
	}
	return &s, nil
}

func (s *Store) ScheduleByID(ctx context.Context, id uuid.UUID) (*model.Schedule, error) {
	return scanSchedule(s.Pool.QueryRow(ctx, `SELECT `+scheduleCols+` FROM schedules s WHERE s.id = $1`, id))
}

// ScheduleView loads a schedule joined with the video title and account username.
func (s *Store) ScheduleView(ctx context.Context, id uuid.UUID) (*model.ScheduleView, error) {
	var v model.ScheduleView
	sch, err := scanSchedule(s.Pool.QueryRow(ctx,
		`SELECT `+scheduleCols+`, v.title, CASE WHEN a.platform = 'youtube' THEN COALESCE(a.tiktok_nickname, a.tiktok_username) ELSE a.tiktok_username END
		 FROM schedules s
		 JOIN videos v ON s.video_id = v.id
		 JOIN tiktok_accounts a ON s.account_id = a.id
		 WHERE s.id = $1`, id), &v.VideoTitle, &v.AccountUsername)
	if err != nil {
		return nil, err
	}
	v.Schedule = *sch
	return &v, nil
}

type ScheduleFilter struct {
	UserID    uuid.UUID
	Start     *time.Time
	End       *time.Time
	APIOnly   bool
	AccountID *uuid.UUID
}

func (s *Store) ListScheduleViews(ctx context.Context, f ScheduleFilter) ([]*model.ScheduleView, error) {
	q := `SELECT ` + scheduleCols + `, v.title, CASE WHEN a.platform = 'youtube' THEN COALESCE(a.tiktok_nickname, a.tiktok_username) ELSE a.tiktok_username END
		FROM schedules s
		JOIN videos v ON s.video_id = v.id
		JOIN tiktok_accounts a ON s.account_id = a.id
		WHERE s.user_id = $1`
	args := []any{f.UserID}
	if f.Start != nil {
		args = append(args, *f.Start)
		q += ` AND s.scheduled_at >= $` + strconv.Itoa(len(args))
	}
	if f.APIOnly {
		q += ` AND s.via_api`
	}
	if f.End != nil {
		args = append(args, *f.End)
		q += ` AND s.scheduled_at < $` + strconv.Itoa(len(args))
	}
	if f.AccountID != nil {
		args = append(args, *f.AccountID)
		q += ` AND s.account_id = $` + strconv.Itoa(len(args))
	}
	q += ` ORDER BY s.scheduled_at`

	rows, err := s.Pool.Query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*model.ScheduleView{}
	for rows.Next() {
		var v model.ScheduleView
		sch, err := scanSchedule(rows, &v.VideoTitle, &v.AccountUsername)
		if err != nil {
			return nil, err
		}
		v.Schedule = *sch
		out = append(out, &v)
	}
	return out, rows.Err()
}

// CreateSchedule inserts a schedule and marks the video as scheduled in one transaction.
func (s *Store) CreateSchedule(ctx context.Context, sc *model.Schedule) error {
	return s.InTx(ctx, func(tx pgx.Tx) error { return insertSchedule(ctx, tx, sc) })
}

func insertSchedule(ctx context.Context, tx pgx.Tx, sc *model.Schedule) error {
	err := tx.QueryRow(ctx,
		`INSERT INTO schedules
			 (user_id, video_id, account_id, scheduled_at, caption, privacy_level, disable_comments,
			  disable_duet, disable_stitch, brand_content_toggle, brand_organic_toggle, platform, youtube_title,
			  youtube_description, youtube_tags, youtube_privacy, youtube_made_for_kids, youtube_category_id, product_version, via_api)
			 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
			 RETURNING id, status, created_at`,
		sc.UserID, sc.VideoID, sc.AccountID, sc.ScheduledAt, sc.Caption, sc.PrivacyLevel,
		sc.DisableComments, sc.DisableDuet, sc.DisableStitch, sc.BrandContentToggle, sc.BrandOrganicToggle,
		platformOrDefault(sc.Platform), sc.YouTubeTitle, sc.YouTubeDescription, nonNilTags(sc.YouTubeTags),
		sc.YouTubePrivacy, sc.YouTubeMadeForKids, categoryOrDefault(sc.YouTubeCategoryID), sc.ProductVersion, sc.ViaAPI).
		Scan(&sc.ID, &sc.Status, &sc.CreatedAt)
	if err != nil || sc.ViaAPI {
		return err
	}
	_, err = tx.Exec(ctx, `UPDATE videos SET status = 'scheduled' WHERE id = $1`, sc.VideoID)
	return err
}

// UpdatePendingSchedule rewrites the user-editable fields of a still-pending schedule.
// It returns ErrNotFound when the schedule is no longer pending (e.g. just claimed).
func (s *Store) UpdatePendingSchedule(ctx context.Context, sc *model.Schedule) error {
	return updateSchedule(ctx, s.Pool, sc, false)
}

func (s *Store) ResumeSchedule(ctx context.Context, sc *model.Schedule) error {
	return updateSchedule(ctx, s.Pool, sc, true)
}

func updateSchedule(ctx context.Context, db querier, sc *model.Schedule, resume bool) error {
	expected := model.StatusPending
	if resume {
		expected = model.StatusPaused
	}
	tag, err := db.Exec(ctx,
		`UPDATE schedules SET scheduled_at=$2, caption=$3, privacy_level=$4, disable_comments=$5,
		   disable_duet=$6, disable_stitch=$7, brand_content_toggle=$8, brand_organic_toggle=$9,
		   youtube_title=$10, youtube_description=$11, youtube_tags=$12, youtube_privacy=$13,
		   youtube_made_for_kids=$14, youtube_category_id=$15, product_version=$16,
           status='pending', error_message=NULL
		 WHERE id=$1 AND status=$17 AND init_sent_at IS NULL`,
		sc.ID, sc.ScheduledAt, sc.Caption, sc.PrivacyLevel, sc.DisableComments, sc.DisableDuet,
		sc.DisableStitch, sc.BrandContentToggle, sc.BrandOrganicToggle,
		sc.YouTubeTitle, sc.YouTubeDescription, nonNilTags(sc.YouTubeTags), sc.YouTubePrivacy,
		sc.YouTubeMadeForKids, categoryOrDefault(sc.YouTubeCategoryID), sc.ProductVersion, expected)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// DeleteSchedule removes a schedule that is not in flight and releases the video.
// It returns ErrNotFound if the schedule is publishing/published (or gone).
func (s *Store) DeleteSchedule(ctx context.Context, id, videoID uuid.UUID) error {
	return s.InTx(ctx, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx,
			`DELETE FROM schedules WHERE id = $1 AND status NOT IN ('publishing', 'published')`, id)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrNotFound
		}
		_, err = tx.Exec(ctx, `UPDATE videos SET status = 'uploaded' WHERE id = $1 AND status = 'scheduled'`, videoID)
		return err
	})
}

func nonNilTags(t []string) []string {
	if t == nil {
		return []string{}
	}
	return t
}

func categoryOrDefault(c string) string {
	if c == "" {
		return "22"
	}
	return c
}

// ---- worker ----

// SaveScheduleState persists the fields the publisher changes.
func (s *Store) SaveScheduleState(ctx context.Context, sc *model.Schedule) error {
	tag, err := s.Pool.Exec(ctx,
		`UPDATE schedules SET status=$2, lease_expires_at=$3, init_sent_at=$4, media_token=$5,
		   media_token_expires_at=$6, tiktok_publish_id=$7, error_message=$8, published_at=$9,
		   youtube_video_id=$10, youtube_session_uri=$11, youtube_offset=$12, youtube_privacy_actual=$13
		 WHERE id=$1 AND status='publishing' AND publish_started_at IS NOT DISTINCT FROM $14`,
		sc.ID, sc.Status, sc.LeaseExpiresAt, sc.InitSentAt, sc.MediaToken, sc.MediaTokenExpiresAt,
		sc.TikTokPublishID, sc.ErrorMessage, sc.PublishedAt,
		sc.YouTubeVideoID, sc.YouTubeSessionURI, sc.YouTubeOffset, sc.YouTubePrivacyActual, sc.PublishStartedAt)
	if err == nil && tag.RowsAffected() != 1 {
		return ErrNotFound
	}
	return err
}

// FinishSchedule sets a terminal status on the schedule and the video atomically.
func (s *Store) FinishSchedule(ctx context.Context, sc *model.Schedule, videoID *uuid.UUID) error {
	return s.InTx(ctx, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx,
			`UPDATE schedules SET status=$2, error_message=$3, lease_expires_at=NULL,
			   media_token_expires_at=$4, published_at=$5, youtube_video_id=$6, youtube_privacy_actual=$7,
			   youtube_session_uri=NULL WHERE id=$1 AND status='publishing' AND publish_started_at IS NOT DISTINCT FROM $8`,
			sc.ID, sc.Status, sc.ErrorMessage, sc.MediaTokenExpiresAt, sc.PublishedAt,
			sc.YouTubeVideoID, sc.YouTubePrivacyActual, sc.PublishStartedAt)
		if err != nil || tag.RowsAffected() == 0 {
			return err
		}
		if sc.ViaAPI {
			switch sc.Status {
			case model.StatusPublished:
				_, err = tx.Exec(ctx, `UPDATE publishing_api_usage SET state='spent' WHERE schedule_id=$1 AND state='reserved'`, sc.ID)
			case model.StatusFailed:
				_, err = tx.Exec(ctx, `UPDATE publishing_api_usage SET state='released' WHERE schedule_id=$1 AND state='reserved'`, sc.ID)
			}
			return err
		}
		if videoID != nil {
			_, err = tx.Exec(ctx, `UPDATE videos SET status=$2 WHERE id=$1`, *videoID, sc.Status)
		}
		return err
	})
}

// RequeueSchedule returns a claimed schedule to the queue.
func (s *Store) RequeueSchedule(ctx context.Context, id, videoID uuid.UUID, errMsg *string) error {
	return s.InTx(ctx, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx,
			`UPDATE schedules SET status='pending', lease_expires_at=NULL, error_message=$2 WHERE id=$1 AND status='publishing' AND init_sent_at IS NULL`, id, errMsg)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE videos SET status='scheduled' WHERE id=$1 AND status='publishing'
            AND EXISTS(SELECT 1 FROM schedules WHERE id=$2 AND NOT via_api AND status='pending')`, videoID, id)
		return err
	})
}

// StuckSchedule is a "publishing" schedule without publish_id whose lease expired.
type StuckSchedule struct {
	ID         uuid.UUID
	VideoID    uuid.UUID
	InitSentAt *time.Time
	Platform   string
	ViaAPI     bool
	// YouTubeVideoID is set when the upload already finished.
	YouTubeVideoID *string
}

// RecoverStuck handles claimed schedules whose worker died before init finished.
// decide maps each one to "retry" (back to pending) or anything else (unconfirmed).
func (s *Store) RecoverStuck(ctx context.Context, unconfirmedMsg, youtubeUnconfirmedMsg string,
	decide func(StuckSchedule) string) (retried, unconfirmed []uuid.UUID, err error) {

	err = s.InTx(ctx, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx,
			`SELECT id, video_id, init_sent_at, platform, youtube_video_id, via_api FROM schedules
			 WHERE status = 'publishing' AND tiktok_publish_id IS NULL
               AND NOT (via_api AND youtube_video_id IS NOT NULL)
			   AND (lease_expires_at IS NULL OR lease_expires_at < now())
			 FOR UPDATE SKIP LOCKED`)
		if err != nil {
			return err
		}
		var stuck []StuckSchedule
		for rows.Next() {
			var st StuckSchedule
			if err := rows.Scan(&st.ID, &st.VideoID, &st.InitSentAt, &st.Platform, &st.YouTubeVideoID, &st.ViaAPI); err != nil {
				rows.Close()
				return err
			}
			stuck = append(stuck, st)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		for _, st := range stuck {
			msg := unconfirmedMsg
			if st.Platform == model.PlatformYouTube {
				msg = youtubeUnconfirmedMsg
			}
			if decide(st) == "retry" {
				if _, err := tx.Exec(ctx,
					`UPDATE schedules SET status='pending', lease_expires_at=NULL WHERE id=$1`, st.ID); err != nil {
					return err
				}
				if _, err := tx.Exec(ctx,
					`UPDATE videos SET status='scheduled' WHERE id=$1 AND status='publishing' AND NOT $2`, st.VideoID, st.ViaAPI); err != nil {
					return err
				}
				retried = append(retried, st.ID)
			} else {
				if _, err := tx.Exec(ctx,
					`UPDATE schedules SET status='unconfirmed', error_message=$2, lease_expires_at=NULL WHERE id=$1`,
					st.ID, msg); err != nil {
					return err
				}
				if _, err := tx.Exec(ctx, `UPDATE videos SET status='unconfirmed' WHERE id=$1 AND NOT $2`, st.VideoID, st.ViaAPI); err != nil {
					return err
				}
				unconfirmed = append(unconfirmed, st.ID)
			}
		}
		return nil
	})
	return
}

// ClaimDue atomically moves due pending schedules to "publishing" with a lease.
func (s *Store) ClaimDue(ctx context.Context, now time.Time, batch int, lease time.Duration) ([]uuid.UUID, error) {
	var ids []uuid.UUID
	err := s.InTx(ctx, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx,
			`WITH due AS (
			   SELECT id FROM schedules
			   WHERE status = 'pending' AND scheduled_at <= $1
			   ORDER BY scheduled_at
			   LIMIT $2
			   FOR UPDATE SKIP LOCKED)
			 UPDATE schedules s
			 SET status='publishing', lease_expires_at=$3, publish_started_at=$1, init_sent_at=NULL
			 FROM due WHERE s.id = due.id AND s.status = 'pending'
			 RETURNING s.id, s.video_id, s.via_api`, now, batch, now.Add(lease))
		if err != nil {
			return err
		}
		var videoIDs []uuid.UUID
		for rows.Next() {
			var id, vid uuid.UUID
			var viaAPI bool
			if err := rows.Scan(&id, &vid, &viaAPI); err != nil {
				rows.Close()
				return err
			}
			ids = append(ids, id)
			if !viaAPI {
				videoIDs = append(videoIDs, vid)
			}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		if len(videoIDs) > 0 {
			_, err = tx.Exec(ctx, `UPDATE videos SET status='publishing' WHERE id = ANY($1)`, videoIDs)
		}
		return err
	})
	return ids, err
}

// InFlight lists accepted uploads awaiting a final status.
func (s *Store) InFlight(ctx context.Context) ([]uuid.UUID, error) {
	rows, err := s.Pool.Query(ctx,
		`SELECT id FROM schedules WHERE status = 'publishing'
            AND (tiktok_publish_id IS NOT NULL OR (via_api AND youtube_video_id IS NOT NULL))`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []uuid.UUID
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// MediaObjectKey returns the video object key for a live PULL_FROM_URL token.
func (s *Store) MediaObjectKey(ctx context.Context, token string) (string, error) {
	var key string
	err := s.Pool.QueryRow(ctx,
		`SELECT v.minio_object_key FROM videos v
		 JOIN schedules s ON s.video_id = v.id
		 WHERE s.media_token = $1 AND s.status = 'publishing' AND s.media_token_expires_at > now()`, token).Scan(&key)
	return key, mapErr(err)
}
