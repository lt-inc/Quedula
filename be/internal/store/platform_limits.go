package store

import (
	"context"
	"crypto/sha256"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/lt-inc/naebalus/be/internal/model"
)

const (
	freeTikTokDay  = 5
	freeYouTubeDay = 2
	// Leave headroom for paid uploads, other clients and retries.
	freeYouTubeProject = 60
)

var (
	ErrCreatorCap    = errors.New("TikTok active creator capacity reached. Resume when a creator slot is available")
	ErrTikTokWindow  = errors.New("Free API: allow at most 5 TikTok posts per channel in any 24 hours")
	ErrYouTubeWindow = errors.New("Free API: allow at most 2 YouTube uploads per user per Pacific day")
	ErrProjectQuota  = errors.New("YouTube upload capacity for free API posts reached. Resume after midnight Pacific time")
)

// Caller holds the user's publishing lock. Check windows on both sides of an
// insertion, excluding the previous version of a schedule during a move.
func checkFreeWindow(ctx context.Context, tx pgx.Tx, sc *model.Schedule) error {
	if sc.Platform == model.PlatformYouTube {
		var n int
		err := tx.QueryRow(ctx, `SELECT count(*) FROM schedules
        WHERE user_id=$1 AND id<>$2 AND platform='youtube'
        AND status IN ('pending','publishing','published','unconfirmed')
        AND (scheduled_at AT TIME ZONE 'America/Los_Angeles')::date =
 ($3::timestamptz AT TIME ZONE 'America/Los_Angeles')::date`, sc.UserID, sc.ID, sc.ScheduledAt).Scan(&n)
		if err != nil {
			return err
		}
		if n >= freeYouTubeDay {
			return ErrYouTubeWindow
		}
		return nil
	}
	rows, err := tx.Query(ctx, `SELECT scheduled_at FROM schedules
        WHERE account_id=$1 AND id<>$2 AND status IN ('pending','publishing','published','unconfirmed')
        AND scheduled_at > $3::timestamptz - interval '24 hours'
        AND scheduled_at < $3::timestamptz + interval '24 hours'
 UNION ALL SELECT $3::timestamptz ORDER BY 1`, sc.AccountID, sc.ID, sc.ScheduledAt)
	if err != nil {
		return err
	}
	times, err := pgx.CollectRows(rows, pgx.RowTo[time.Time])
	if err != nil {
		return err
	}
	for i := freeTikTokDay; i < len(times); i++ {
		if times[i].Sub(times[i-freeTikTokDay]) < 24*time.Hour {
			return ErrTikTokWindow
		}
	}
	return nil
}

// Reserve an actual provider call immediately before sending. Count every
// Quedula client path against the headroom available to free API schedules.
// Provider attempts are independent of the monthly confirmed-post ledger.
func (s *Store) RecordPublishingAttempt(ctx context.Context, sc *model.Schedule, account *model.TikTokAccount, creatorCap int) error {
	channel := sha256.Sum256([]byte(strings.ToLower(account.TikTokUsername)))
	return s.InTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(847214, hashtext($1))`, account.Platform); err != nil {
			return err
		}
		var free bool
		err := tx.QueryRow(ctx, `SELECT COALESCE(u.free_tier,false) FROM schedules s
        LEFT JOIN publishing_api_usage u ON u.schedule_id=s.id
        WHERE s.id=$1 AND s.status='publishing' AND s.init_sent_at IS NULL
        AND s.publish_started_at=$2 FOR UPDATE OF s`, sc.ID, sc.PublishStartedAt).Scan(&free)
		if err != nil {
			return mapErr(err)
		}
		if _, err := tx.Exec(ctx, `DELETE FROM publishing_attempts WHERE platform=$1
        AND attempted_at < now()-interval '48 hours'`, account.Platform); err != nil {
			return err
		}
		if free && account.Platform == model.PlatformTikTok {
			var count, active int
			if err := tx.QueryRow(ctx, `SELECT count(*) FILTER(WHERE channel_hash=$1),count(DISTINCT channel_hash)
        FROM publishing_attempts WHERE platform='tiktok' AND attempted_at>now()-interval '24 hours'`, channel[:]).Scan(&count, &active); err != nil {
				return err
			}
			if count == 0 && active >= creatorCap {
				return ErrCreatorCap
			}
			if count >= freeTikTokDay {
				return ErrTikTokWindow
			}
		}
		if free && account.Platform == model.PlatformYouTube {
			var total, personal int
			err := tx.QueryRow(ctx, `SELECT count(*), count(*) FILTER(WHERE user_id=$1)
        FROM publishing_attempts WHERE platform='youtube' AND attempted_at >=
        (date_trunc('day',now() AT TIME ZONE 'America/Los_Angeles') AT TIME ZONE 'America/Los_Angeles')`, sc.UserID).Scan(&total, &personal)
			if err != nil {
				return err
			}
			if personal >= freeYouTubeDay {
				return ErrYouTubeWindow
			}
			if total >= freeYouTubeProject {
				return ErrProjectQuota
			}
		}
		_, err = tx.Exec(ctx, `INSERT INTO publishing_attempts(platform,channel_hash,user_id) VALUES ($1,$2,$3)`, account.Platform, channel[:], sc.UserID)
		return err
	})
}
