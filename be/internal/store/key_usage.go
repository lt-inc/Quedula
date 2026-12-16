package store

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/lt-inc/naebalus/be/internal/model"
)

var ErrAPIRequestLimit = errors.New("daily API request limit reached")

// Use the same DB clock (not the caller's timezone) in enforcement and reporting.
const todayCount = `CASE WHEN last_used_at >= date_trunc('day', statement_timestamp(), 'UTC')
	THEN requests_today ELSE 0 END`

// AdmitPublishingRequest counts authenticated requests entering /v1, including
// downstream errors, but not requests rejected by authentication or policy.
// Serialize per user across replicas. Read the total after acquiring the lock
// in a separate statement so READ COMMITTED observes the previous writer.
// Revoking, issuing or rotating keys does not reset the shared allowance.
func (s *Store) AdmitPublishingRequest(ctx context.Context, key PublishingKey, limit int64) error {
	if limit < 0 {
		return ErrAPIRequestLimit
	}
	return s.InTx(ctx, func(tx pgx.Tx) error {
		if err := lockPublishingUser(ctx, tx, key.UserID); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `UPDATE publishing_api_keys SET
			first_used_at = coalesce(first_used_at, statement_timestamp()),
			last_used_at = statement_timestamp(),
			requests_total = requests_total + 1,
			requests_today = (`+todayCount+`) + 1
			WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND product_version=$3
			AND ($4::bigint = 0 OR $4 > (
				SELECT coalesce(sum(`+todayCount+`), 0) FROM publishing_api_keys WHERE user_id=$2
			))`, key.ID, key.UserID, key.Version, limit)
		if err != nil || tag.RowsAffected() == 1 {
			return err
		}
		var valid bool
		err = tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM publishing_api_keys
			WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND product_version=$3)`,
			key.ID, key.UserID, key.Version).Scan(&valid)
		if err != nil {
			return err
		}
		if !valid {
			return ErrNotFound
		}
		return ErrAPIRequestLimit
	})
}

type KeyActivity struct {
	ID            uuid.UUID  `json:"id"`
	Name          string     `json:"name"`
	Prefix        string     `json:"prefix"`
	CreatedAt     time.Time  `json:"created_at"`
	FirstUsedAt   *time.Time `json:"first_used_at"`
	LastUsedAt    *time.Time `json:"last_used_at"`
	RequestsToday int64      `json:"requests_today"`
	RequestsTotal int64      `json:"requests_total"`
	RevokedAt     *time.Time `json:"revoked_at"`
	Inactive      bool       `json:"inactive"`
}

type ConnectedChannel struct {
	Platform string `json:"platform"`
	Name     string `json:"name"`
}

type UsageLimit struct {
	Name   string `json:"name"`
	Used   int    `json:"used"`
	Limit  int    `json:"limit"`
	Unit   string `json:"unit"`
	Period string `json:"period"`
}

type PublishingActivity struct {
	RequestsToday int64              `json:"requests_today"`
	Keys          []KeyActivity      `json:"keys"`
	Channels      []ConnectedChannel `json:"channels"`
	Limits        []UsageLimit       `json:"effective_limits"`
}

// UsageOwner resolves only the internal user id, never a password hash or e-mail.
func (s *Store) UsageOwner(ctx context.Context, subject uuid.UUID) (uuid.UUID, error) {
	var user uuid.UUID
	err := s.Pool.QueryRow(ctx, "SELECT id FROM users WHERE ltid_subject=$1", subject).Scan(&user)
	return user, mapErr(err)
}

func (s *Store) PublishingActivity(ctx context.Context, user uuid.UUID, access model.ProductAccess) (PublishingActivity, error) {
	var usage PublishingActivity
	rows, err := s.Pool.Query(ctx, `SELECT id, name, left(prefix,12), created_at,
		first_used_at, last_used_at, `+todayCount+`, requests_total, revoked_at,
		(product_version<>$2 OR revoked_at IS NOT NULL OR $3)
		FROM publishing_api_keys WHERE user_id=$1 ORDER BY created_at DESC, id`,
		user, access.CredentialVersion, access.Blocked)
	if err != nil {
		return usage, err
	}
	usage.Keys, err = pgx.CollectRows(rows, pgx.RowToStructByPos[KeyActivity])
	if err != nil {
		return usage, err
	}
	for _, k := range usage.Keys {
		usage.RequestsToday += k.RequestsToday
	}
	// The same destination table holds YouTube and TikTok. Telegram links
	// are optional sources; never expose chat IDs, credentials or provider tokens.
	rows, err = s.Pool.Query(ctx, `SELECT platform, CASE WHEN platform='youtube' THEN coalesce(nullif(tiktok_nickname,''),tiktok_username) ELSE tiktok_username END
		FROM tiktok_accounts WHERE user_id=$1
		UNION ALL SELECT 'telegram', channel_name FROM flow_links
		WHERE user_id=$1 AND channel_id IS NOT NULL AND channel_name IS NOT NULL
		AND version=$2 ORDER BY 1,2`, user, access.CredentialVersion)
	if err != nil {
		return usage, err
	}
	usage.Channels, err = pgx.CollectRows(rows, pgx.RowToStructByPos[ConnectedChannel])
	if err != nil {
		return usage, err
	}
	if access.Covers(time.Now()) {
		spent, reserved, err := s.PublicationCounts(ctx, user, access.PeriodID)
		if err != nil {
			return usage, err
		}
		ids, err := s.APIAccountIDs(ctx, user)
		if err != nil {
			return usage, err
		}
		period := access.StartsAt.UTC().Format("2006-01-02") + " — " + access.EndsAt.UTC().Format("2006-01-02") + " UTC"
		usage.Limits = []UsageLimit{
			{Name: "Публикации с учётом резерва", Used: spent + reserved, Limit: access.PublicationLimit, Unit: "публ.", Period: period},
			{Name: "Выбранные каналы API", Used: len(ids), Limit: access.AccountLimit, Unit: "кан.", Period: period},
		}
	}
	return usage, nil
}
