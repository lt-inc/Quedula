package store

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/model"
)

const userCols = "id, email, name, password_hash, is_active, email_verified, created_at, ltid_subject"

func scanUser(row interface{ Scan(...any) error }) (*model.User, error) {
	var u model.User
	err := row.Scan(&u.ID, &u.Email, &u.Name, &u.PasswordHash, &u.IsActive, &u.EmailVerified, &u.CreatedAt, &u.LtIDSubject)
	if err != nil {
		return nil, mapErr(err)
	}
	return &u, nil
}

func (s *Store) CreateUser(ctx context.Context, email string, name *string, passwordHash string) (*model.User, error) {
	return scanUser(s.Pool.QueryRow(ctx,
		`INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING `+userCols,
		email, name, passwordHash))
}

func (s *Store) UserByID(ctx context.Context, id uuid.UUID) (*model.User, error) {
	return scanUser(s.Pool.QueryRow(ctx, `SELECT `+userCols+` FROM users WHERE id = $1`, id))
}

func (s *Store) UserByEmail(ctx context.Context, email string) (*model.User, error) {
	return scanUser(s.Pool.QueryRow(ctx, `SELECT `+userCols+` FROM users WHERE email = $1`, email))
}

func (s *Store) UserByLtID(ctx context.Context, subject uuid.UUID) (*model.User, error) {
	return scanUser(s.Pool.QueryRow(ctx, `SELECT `+userCols+` FROM users WHERE ltid_subject = $1`, subject))
}

func (s *Store) CreateLtIDUser(ctx context.Context, subject uuid.UUID, email string) (*model.User, error) {
	return scanUser(s.Pool.QueryRow(ctx, `INSERT INTO users (email, ltid_subject, email_verified)
        VALUES ($1, $2, true) RETURNING `+userCols, email, subject))
}

func (s *Store) LinkLtIDUser(ctx context.Context, id, subject uuid.UUID, oldHash string) (*model.User, error) {
	return scanUser(s.Pool.QueryRow(ctx, `UPDATE users SET ltid_subject = $2
        WHERE id = $1 AND (ltid_subject IS NULL OR ltid_subject = $2) AND is_active
          AND password_hash = $3 RETURNING `+userCols, id, subject, oldHash))
}

// UpdateProfile sets name and e-mail (callers pass the final values).
func (s *Store) UpdateProfile(ctx context.Context, id uuid.UUID, email string, name *string) (*model.User, error) {
	return scanUser(s.Pool.QueryRow(ctx,
		`UPDATE users SET email = $2, name = $3 WHERE id = $1 RETURNING `+userCols, id, email, name))
}

func (s *Store) SetPasswordHash(ctx context.Context, id uuid.UUID, hash string) error {
	_, err := s.Pool.Exec(ctx, `UPDATE users SET password_hash = $2 WHERE id = $1`, id, hash)
	return err
}

func (s *Store) SetEmailVerified(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `UPDATE users SET email_verified = true WHERE id = $1`, id)
	return err
}

// DeleteUser removes the user; accounts, videos, schedules and tokens cascade.
func (s *Store) DeleteUser(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, id)
	return mapErr(err)
}

// ---- password_reset_tokens (also e-mail verification) ----

func (s *Store) InsertToken(ctx context.Context, userID uuid.UUID, tokenHash string, expiresAt time.Time) error {
	_, err := s.Pool.Exec(ctx,
		`INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
		userID, tokenHash, expiresAt)
	return err
}

const tokenCols = "id, user_id, token_hash, expires_at, used_at, created_at"

func scanToken(row interface{ Scan(...any) error }) (*model.Token, error) {
	var t model.Token
	if err := row.Scan(&t.ID, &t.UserID, &t.TokenHash, &t.ExpiresAt, &t.UsedAt, &t.CreatedAt); err != nil {
		return nil, mapErr(err)
	}
	return &t, nil
}

// ValidToken finds an unused, unexpired token by hash.
func (s *Store) ValidToken(ctx context.Context, tokenHash string) (*model.Token, error) {
	return scanToken(s.Pool.QueryRow(ctx,
		`SELECT `+tokenCols+` FROM password_reset_tokens
		 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()`, tokenHash))
}

// LongLivedToken finds a token by hash that was issued with a TTL of at least minTTL
// (e-mail verification tokens live 24h, password-reset tokens 15 min), whether or
// not it was used already.
func (s *Store) LongLivedToken(ctx context.Context, tokenHash string, minTTL time.Duration) (*model.Token, error) {
	return scanToken(s.Pool.QueryRow(ctx,
		`SELECT `+tokenCols+` FROM password_reset_tokens
		 WHERE token_hash = $1 AND expires_at - created_at >= make_interval(secs => $2)`,
		tokenHash, minTTL.Seconds()))
}

func (s *Store) MarkTokenUsed(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `UPDATE password_reset_tokens SET used_at = now() WHERE id = $1`, id)
	return err
}

// ConsumeToken atomically marks a valid token as used and returns it. It prevents
// two concurrent requests from redeeming the same token.
func (s *Store) ConsumeToken(ctx context.Context, tokenHash string) (*model.Token, error) {
	return scanToken(s.Pool.QueryRow(ctx,
		`UPDATE password_reset_tokens SET used_at = now()
		 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
		 RETURNING `+tokenCols, tokenHash))
}
