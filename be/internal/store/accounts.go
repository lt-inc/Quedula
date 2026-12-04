package store

import (
	"context"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/model"
)

const accountCols = `id, user_id, tiktok_username, tiktok_nickname, avatar_url, avatar_key,
	access_token, refresh_token, token_expires_at, privacy_level_options, max_video_duration_sec,
	comment_disabled, duet_disabled, stitch_disabled, can_post, can_post_reason, created_at, updated_at, platform`

func scanAccount(row interface{ Scan(...any) error }) (*model.TikTokAccount, error) {
	var a model.TikTokAccount
	err := row.Scan(&a.ID, &a.UserID, &a.TikTokUsername, &a.TikTokNickname, &a.AvatarURL, &a.AvatarKey,
		&a.AccessToken, &a.RefreshToken, &a.TokenExpiresAt, &a.PrivacyLevelOptions, &a.MaxVideoDurationSec,
		&a.CommentDisabled, &a.DuetDisabled, &a.StitchDisabled, &a.CanPost, &a.CanPostReason,
		&a.CreatedAt, &a.UpdatedAt, &a.Platform)
	if err != nil {
		return nil, mapErr(err)
	}
	return &a, nil
}

func (s *Store) AccountByID(ctx context.Context, id uuid.UUID) (*model.TikTokAccount, error) {
	return scanAccount(s.Pool.QueryRow(ctx, `SELECT `+accountCols+` FROM tiktok_accounts WHERE id = $1`, id))
}

// AccountByUsername finds an account by TikTok username or (platform youtube) channel id.
func (s *Store) AccountByUsername(ctx context.Context, userID uuid.UUID, platform, username string) (*model.TikTokAccount, error) {
	return scanAccount(s.Pool.QueryRow(ctx,
		`SELECT `+accountCols+` FROM tiktok_accounts WHERE user_id = $1 AND platform = $2 AND tiktok_username = $3`,
		userID, platform, username))
}

func (s *Store) AccountsByUser(ctx context.Context, userID uuid.UUID) ([]*model.TikTokAccount, error) {
	rows, err := s.Pool.Query(ctx,
		`SELECT `+accountCols+` FROM tiktok_accounts WHERE user_id = $1 ORDER BY created_at`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*model.TikTokAccount{}
	for rows.Next() {
		a, err := scanAccount(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// InsertAccount creates an account and fills a.ID / a.CreatedAt / a.UpdatedAt.
func (s *Store) InsertAccount(ctx context.Context, a *model.TikTokAccount) error {
	return mapErr(s.Pool.QueryRow(ctx,
		`INSERT INTO tiktok_accounts
		 (user_id, tiktok_username, tiktok_nickname, avatar_url, avatar_key, access_token, refresh_token,
		  token_expires_at, privacy_level_options, max_video_duration_sec, comment_disabled, duet_disabled,
		  stitch_disabled, can_post, can_post_reason, platform)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
		 RETURNING id, created_at, updated_at`,
		a.UserID, a.TikTokUsername, a.TikTokNickname, a.AvatarURL, a.AvatarKey, a.AccessToken, a.RefreshToken,
		a.TokenExpiresAt, a.PrivacyLevelOptions, a.MaxVideoDurationSec, a.CommentDisabled, a.DuetDisabled,
		a.StitchDisabled, a.CanPost, a.CanPostReason, platformOrDefault(a.Platform)).Scan(&a.ID, &a.CreatedAt, &a.UpdatedAt))
}

// SaveAccount persists every mutable column of the account.
func (s *Store) SaveAccount(ctx context.Context, a *model.TikTokAccount) error {
	return mapErr(s.Pool.QueryRow(ctx,
		`UPDATE tiktok_accounts SET
		   tiktok_nickname=$2, avatar_url=$3, avatar_key=$4, access_token=$5, refresh_token=$6,
		   token_expires_at=$7, privacy_level_options=$8, max_video_duration_sec=$9, comment_disabled=$10,
		   duet_disabled=$11, stitch_disabled=$12, can_post=$13, can_post_reason=$14, updated_at=$15
		 WHERE id=$1 RETURNING updated_at`,
		a.ID, a.TikTokNickname, a.AvatarURL, a.AvatarKey, a.AccessToken, a.RefreshToken,
		a.TokenExpiresAt, a.PrivacyLevelOptions, a.MaxVideoDurationSec, a.CommentDisabled,
		a.DuetDisabled, a.StitchDisabled, a.CanPost, a.CanPostReason, a.UpdatedAt).Scan(&a.UpdatedAt))
}

func platformOrDefault(p string) string {
	if p == "" {
		return model.PlatformTikTok
	}
	return p
}

func (s *Store) DeleteAccount(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM tiktok_accounts WHERE id = $1`, id)
	return mapErr(err)
}

// AvatarKeysByUser lists MinIO avatar keys of a user's accounts.
func (s *Store) AvatarKeysByUser(ctx context.Context, userID uuid.UUID) ([]string, error) {
	rows, err := s.Pool.Query(ctx,
		`SELECT avatar_key FROM tiktok_accounts WHERE user_id = $1 AND avatar_key IS NOT NULL`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var keys []string
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			return nil, err
		}
		keys = append(keys, k)
	}
	return keys, rows.Err()
}
