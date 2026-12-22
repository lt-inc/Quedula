package store

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/lt-inc/naebalus/be/internal/model"
)

var (
	ErrPublishingLimit = errors.New("publication limit reached")
	ErrAPIAccount      = errors.New("account is not active for the publishing API")
	ErrRequestKey      = errors.New("idempotency key was already used with a different request")
	ErrAPIPeriod       = errors.New("scheduled time is outside the assigned tariff period")
)

type PublishingKey struct {
	ID        uuid.UUID `json:"id"`
	UserID    uuid.UUID `json:"-"`
	Name      string    `json:"name"`
	Prefix    string    `json:"prefix"`
	Version   uint64    `json:"-"`
	CreatedAt time.Time `json:"created_at"`
}

func scanPublishingKey(row interface{ Scan(...any) error }) (PublishingKey, error) {
	var key PublishingKey
	err := row.Scan(&key.ID, &key.UserID, &key.Name, &key.Prefix, &key.Version, &key.CreatedAt)
	return key, mapErr(err)
}

const publishingKeyCols = "id, user_id, name, prefix, product_version, created_at"

func (s *Store) PublishingKeyByHash(ctx context.Context, hash string) (PublishingKey, error) {
	return scanPublishingKey(s.Pool.QueryRow(ctx, `SELECT `+publishingKeyCols+`
        FROM publishing_api_keys WHERE token_hash=$1 AND revoked_at IS NULL`, hash))
}

func (s *Store) PublicationCounts(ctx context.Context, user uuid.UUID, period *uuid.UUID) (spent, reserved int, err error) {
	err = s.Pool.QueryRow(ctx, `SELECT count(*) FILTER (WHERE state='spent'), count(*) FILTER (WHERE state='reserved')
 FROM publishing_api_usage WHERE user_id=$1 AND period_id=$2`, user, period).Scan(&spent, &reserved)
	return
}

func (s *Store) PublishingKeys(ctx context.Context, user uuid.UUID, version uint64) ([]PublishingKey, error) {
	rows, err := s.Pool.Query(ctx, `SELECT `+publishingKeyCols+` FROM publishing_api_keys
        WHERE user_id=$1 AND product_version=$2 AND revoked_at IS NULL ORDER BY created_at DESC`, user, version)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	keys := []PublishingKey{}
	for rows.Next() {
		key, err := scanPublishingKey(rows)
		if err != nil {
			return nil, err
		}
		keys = append(keys, key)
	}
	return keys, rows.Err()
}

func (s *Store) CreatePublishingKey(ctx context.Context, user uuid.UUID, name, prefix, hash string, version uint64) (PublishingKey, error) {
	return scanPublishingKey(s.Pool.QueryRow(ctx, `INSERT INTO publishing_api_keys
        (user_id,name,prefix,token_hash,product_version) VALUES ($1,$2,$3,$4,$5) RETURNING `+publishingKeyCols,
		user, name, prefix, hash, version))
}

func (s *Store) RevokePublishingKey(ctx context.Context, user, key uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `UPDATE publishing_api_keys SET revoked_at=COALESCE(revoked_at,now())
        WHERE id=$1 AND user_id=$2`, key, user)
	return err
}

func (s *Store) APIAccountIDs(ctx context.Context, user uuid.UUID) ([]uuid.UUID, error) {
	rows, err := s.Pool.Query(ctx, `SELECT account_id FROM publishing_api_accounts WHERE user_id=$1`, user)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
}

func lockPublishingUser(ctx context.Context, tx pgx.Tx, id uuid.UUID) error {
	return mapErr(tx.QueryRow(ctx, `SELECT id FROM users WHERE id=$1 AND is_active FOR UPDATE`, id).Scan(&id))
}

func (s *Store) ReplaceAPIAccounts(ctx context.Context, user uuid.UUID, ids []uuid.UUID, limit int) error {
	if len(ids) > limit {
		return ErrAPIAccount
	}
	return s.InTx(ctx, func(tx pgx.Tx) error {
		if err := lockPublishingUser(ctx, tx, user); err != nil {
			return err
		}
		var count int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM tiktok_accounts
            WHERE user_id=$1 AND id=ANY($2)`, user, ids).Scan(&count); err != nil {
			return err
		}
		if count != len(ids) {
			return ErrAPIAccount
		}
		if _, err := tx.Exec(ctx, `DELETE FROM publishing_api_accounts WHERE user_id=$1`, user); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO publishing_api_accounts(user_id,account_id)
            SELECT $1, id FROM tiktok_accounts WHERE user_id=$1 AND id=ANY($2)`, user, ids); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE schedules SET status='paused', lease_expires_at=NULL,
            error_message='Channel is no longer active for the publishing API'
            WHERE user_id=$1 AND via_api AND status IN ('pending','publishing')
                AND init_sent_at IS NULL
                AND NOT EXISTS (SELECT 1 FROM publishing_api_accounts a WHERE a.user_id=$1 AND a.account_id=schedules.account_id)`, user)
		return err
	})
}

func apiAccountAllowed(ctx context.Context, db querier, user, account uuid.UUID, limit int) (bool, error) {
	var allowed bool
	err := db.QueryRow(ctx, `SELECT count(*) <= $3 AND COALESCE(bool_or(account_id=$2),false)
        FROM publishing_api_accounts WHERE user_id=$1`, user, account, limit).Scan(&allowed)
	return allowed, err
}

func (s *Store) APIAccountAllowed(ctx context.Context, user, account uuid.UUID, limit int) (bool, error) {
	return apiAccountAllowed(ctx, s.Pool, user, account, limit)
}

func (s *Store) APIPublicationMatchesPeriod(ctx context.Context, schedule, period uuid.UUID) (bool, error) {
	var reserved bool
	err := s.Pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM publishing_api_usage WHERE schedule_id=$1
        AND period_id=$2 AND state='reserved')`, schedule, period).Scan(&reserved)
	return reserved, err
}

func publishingRequest(ctx context.Context, db querier, user uuid.UUID, key, hash string) (uuid.UUID, error) {
	var id uuid.UUID
	var oldHash string
	err := db.QueryRow(ctx, `SELECT schedule_id,request_hash FROM publishing_api_usage
        WHERE user_id=$1 AND request_key=$2`, user, key).Scan(&id, &oldHash)
	if err != nil {
		return uuid.Nil, mapErr(err)
	}
	if oldHash != hash {
		return uuid.Nil, ErrRequestKey
	}
	return id, nil
}

func (s *Store) PublishingRequest(ctx context.Context, user uuid.UUID, key, hash string) (uuid.UUID, error) {
	return publishingRequest(ctx, s.Pool, user, key, hash)
}

func validatePublishingReservation(ctx context.Context, tx pgx.Tx, sc *model.Schedule, access model.ProductAccess) error {
	if !access.Covers(time.Now()) || !access.Covers(sc.ScheduledAt) {
		return ErrAPIPeriod
	}
	allowed, err := apiAccountAllowed(ctx, tx, sc.UserID, sc.AccountID, access.AccountLimit)
	if err != nil {
		return err
	}
	if !allowed {
		return ErrAPIAccount
	}
	if access.Free {
		if err := checkFreeWindow(ctx, tx, sc); err != nil {
			return err
		}
	}
	// Moving an existing reservation inside the same period does not consume an extra slot.
	var used int
	err = tx.QueryRow(ctx, `SELECT count(*) FROM publishing_api_usage
        WHERE period_id=$1 AND state IN ('spent','reserved') AND schedule_id<>$2`, *access.PeriodID, sc.ID).Scan(&used)
	if err != nil {
		return err
	}
	if !access.Unlimited && used >= access.PublicationLimit {
		return ErrPublishingLimit
	}
	return nil
}

func (s *Store) CreateAPISchedule(ctx context.Context, sc *model.Schedule, access model.ProductAccess, key, hash string) (bool, error) {
	return s.reserveSchedule(ctx, sc, access, key, hash, nil)
}

type FlowClaim struct {
	ID, Lease uuid.UUID
	Slots     []time.Time
}

func (s *Store) ScheduleFlow(ctx context.Context, sc *model.Schedule, access model.ProductAccess, claim FlowClaim) error {
	_, err := s.reserveSchedule(ctx, sc, access, "flow:"+claim.ID.String(), claim.ID.String(), &claim)
	return err
}

func (s *Store) reserveSchedule(ctx context.Context, sc *model.Schedule, access model.ProductAccess, key, hash string, claim *FlowClaim) (bool, error) {
	replay := false
	err := s.InTx(ctx, func(tx pgx.Tx) error {
		if err := lockPublishingUser(ctx, tx, sc.UserID); err != nil {
			return err
		}
		id, err := publishingRequest(ctx, tx, sc.UserID, key, hash)
		if err == nil {
			sc.ID, replay = id, true
			return nil
		}
		if !errors.Is(err, ErrNotFound) {
			return err
		}
		if claim != nil {
			// Fence expired workers and serialize pause/removal with the calendar reservation.
			var valid bool
			if err := tx.QueryRow(ctx, `SELECT true FROM flow_items i JOIN posting_flows f ON f.id=i.flow_id
 WHERE i.id=$1 AND i.lease=$2 AND i.state='ready' AND NOT f.paused AND f.user_id=$3 AND f.account_id=$4 AND i.video_id=$5 AND f.version=$6 FOR UPDATE OF f,i`, claim.ID, claim.Lease, sc.UserID, sc.AccountID, sc.VideoID, access.CredentialVersion).Scan(&valid); err != nil {
				return err
			}
			var available bool
			for _, slot := range claim.Slots {
				if !slot.After(time.Now()) {
					continue
				}
				if !access.Covers(slot) {
					break
				}
				var busy bool
				if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM schedules WHERE account_id=$1 AND status NOT IN ('cancelled','failed') AND scheduled_at >= $2::timestamptz AND scheduled_at < $2::timestamptz + interval '1 minute')`, sc.AccountID, slot).Scan(&busy); err != nil {
					return err
				}
				if busy {
					continue
				}
				sc.ScheduledAt = slot
				err := validatePublishingReservation(ctx, tx, sc, access)
				if errors.Is(err, ErrTikTokWindow) || errors.Is(err, ErrYouTubeWindow) {
					continue
				}
				if err != nil {
					return err
				}
				available = true
				break
			}
			if !available {
				return ErrAPIPeriod
			}
		} else if err := validatePublishingReservation(ctx, tx, sc, access); err != nil {
			return err
		}
		if err := insertSchedule(ctx, tx, sc); err != nil {
			return err
		}
		if claim != nil {
			if _, err := tx.Exec(ctx, `UPDATE flow_items SET state='scheduled',schedule_id=$2,lease=NULL,detail='' WHERE id=$1`, claim.ID, sc.ID); err != nil {
				return err
			}
		}
		_, err = tx.Exec(ctx, `INSERT INTO publishing_api_usage
            (schedule_id,user_id,period_id,request_key,request_hash,state,free_tier) VALUES ($1,$2,$3,$4,$5,'reserved',$6)`,
			sc.ID, sc.UserID, *access.PeriodID, key, hash, access.Free)
		return err
	})
	return replay, err
}

func (s *Store) UpdateAPISchedule(ctx context.Context, sc *model.Schedule, access model.ProductAccess, resume bool) error {
	return s.InTx(ctx, func(tx pgx.Tx) error {
		if err := lockPublishingUser(ctx, tx, sc.UserID); err != nil {
			return err
		}
		if err := validatePublishingReservation(ctx, tx, sc, access); err != nil {
			return err
		}
		if err := updateSchedule(ctx, tx, sc, resume); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `UPDATE publishing_api_usage SET period_id=$2,state='reserved',free_tier=$3
            WHERE schedule_id=$1 AND state='reserved'`, sc.ID, *access.PeriodID, access.Free)
		if err == nil && tag.RowsAffected() != 1 {
			return ErrNotFound
		}
		return err
	})
}

func (s *Store) CancelAPISchedule(ctx context.Context, id uuid.UUID) error {
	return s.InTx(ctx, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE schedules SET status='cancelled', error_message=NULL
            WHERE id=$1 AND via_api AND status IN ('pending','paused','cancelled') AND init_sent_at IS NULL`, id)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return ErrNotFound
		}
		_, err = tx.Exec(ctx, `UPDATE publishing_api_usage SET state='released'
            WHERE schedule_id=$1 AND state='reserved'`, id)
		return err
	})
}

func (s *Store) PauseSchedule(ctx context.Context, id uuid.UUID, reason string) error {
	_, err := s.Pool.Exec(ctx, `WITH paused AS (
        UPDATE schedules SET status='paused', error_message=$2, lease_expires_at=NULL
        WHERE id=$1 AND status IN ('pending','publishing') AND init_sent_at IS NULL
        RETURNING video_id, via_api
    ) UPDATE videos SET status='scheduled' WHERE status='publishing' AND id IN
        (SELECT video_id FROM paused WHERE NOT via_api)`, id, reason)
	return err
}

func (s *Store) PauseObsoleteSchedules(ctx context.Context, user uuid.UUID, access model.ProductAccess) error {
	_, err := s.Pool.Exec(ctx, `WITH paused AS (UPDATE schedules s SET status='paused', lease_expires_at=NULL,
        error_message='Publishing access changed. Review this publication before resuming.'
        WHERE s.user_id=$1 AND s.status IN ('pending','publishing') AND s.init_sent_at IS NULL AND
          ($2 OR s.product_version<>$3 OR (s.via_api AND
             ($4::timestamptz IS NULL OR s.scheduled_at < $4 OR $5::timestamptz IS NULL OR s.scheduled_at >= $5 OR
              $5 <= now() OR (SELECT count(*) FROM publishing_api_accounts a WHERE a.user_id=$1) > $6 OR
              NOT EXISTS (SELECT 1 FROM publishing_api_accounts a WHERE a.user_id=$1 AND a.account_id=s.account_id))))
        RETURNING video_id, via_api)
        UPDATE videos SET status='scheduled' WHERE status='publishing' AND id IN
            (SELECT video_id FROM paused WHERE NOT via_api)`,
		user, access.Blocked, access.CredentialVersion, access.StartsAt, access.EndsAt, access.AccountLimit)
	return err
}

type PendingProductUser struct {
	ID      uuid.UUID
	Subject uuid.UUID
}

func (s *Store) PendingProductUsers(ctx context.Context) ([]PendingProductUser, error) {
	rows, err := s.Pool.Query(ctx, `SELECT DISTINCT u.id,u.ltid_subject AS subject FROM schedules s
        JOIN users u ON u.id=s.user_id WHERE u.ltid_subject IS NOT NULL
        AND s.status IN ('pending','publishing') AND s.init_sent_at IS NULL`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByName[PendingProductUser])
}
