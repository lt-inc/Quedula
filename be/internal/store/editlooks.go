package store

import (
	"context"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/model"
)

const maxLooksPerUser = 50

func (s *Store) CountLooks(ctx context.Context, userID uuid.UUID) (int, error) {
	var n int
	err := s.Pool.QueryRow(ctx, `SELECT count(*) FROM edit_looks WHERE user_id=$1`, userID).Scan(&n)
	return n, err
}

// MaxLooksPerUser is the per-user cap checked by the API.
func MaxLooksPerUser() int { return maxLooksPerUser }

// InsertLook stores a look; a duplicate name for the user is ErrConflict.
func (s *Store) InsertLook(ctx context.Context, l *model.EditLook) error {
	return mapErr(s.Pool.QueryRow(ctx,
		`INSERT INTO edit_looks (user_id, name, description, look) VALUES ($1,$2,$3,$4)
		 RETURNING id, created_at`, l.UserID, l.Name, l.Description, l.Look).Scan(&l.ID, &l.CreatedAt))
}

func (s *Store) LooksByUser(ctx context.Context, userID uuid.UUID, limit int) ([]*model.EditLook, error) {
	rows, err := s.Pool.Query(ctx,
		`SELECT id, user_id, name, description, look, created_at FROM edit_looks
		 WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2`, userID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*model.EditLook{}
	for rows.Next() {
		var l model.EditLook
		if err := rows.Scan(&l.ID, &l.UserID, &l.Name, &l.Description, &l.Look, &l.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, &l)
	}
	return out, rows.Err()
}

// DeleteLook removes a look owned by the user; ErrNotFound if there is none.
func (s *Store) DeleteLook(ctx context.Context, userID, id uuid.UUID) error {
	tag, err := s.Pool.Exec(ctx, `DELETE FROM edit_looks WHERE id=$1 AND user_id=$2`, id, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}
