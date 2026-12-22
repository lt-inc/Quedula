package store

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/lt-inc/naebalus/be/internal/model"
)

const videoCols = `id, user_id, title, description, hashtags, filename, minio_object_key, file_size,
	duration_sec, thumbnail_key, status, created_at`

func scanVideo(row interface{ Scan(...any) error }) (*model.Video, error) {
	var v model.Video
	err := row.Scan(&v.ID, &v.UserID, &v.Title, &v.Description, &v.Hashtags, &v.Filename, &v.MinioObjectKey,
		&v.FileSize, &v.DurationSec, &v.ThumbnailKey, &v.Status, &v.CreatedAt)
	if err != nil {
		return nil, mapErr(err)
	}
	return &v, nil
}

func (s *Store) InsertVideo(ctx context.Context, v *model.Video) error {
	return insertVideo(ctx, s.Pool, v)
}

const FreeLibraryBytes = 2 << 30

var ErrLibraryFull = errors.New("Free API uploads require space in the 2 GiB video library. Remove unused videos or reuse an uploaded video ID")

func libraryBytes(ctx context.Context, db querier, user uuid.UUID) (int64, error) {
	var used int64
	err := db.QueryRow(ctx, `SELECT COALESCE(sum(file_size),0) FROM videos WHERE user_id=$1 AND archived_at IS NULL`, user).Scan(&used)
	return used, err
}

func (s *Store) LibraryBytes(ctx context.Context, user uuid.UUID) (int64, error) {
	return libraryBytes(ctx, s.Pool, user)
}

func (s *Store) InsertFreeAPIVideo(ctx context.Context, v *model.Video) error {
	return s.InTx(ctx, func(tx pgx.Tx) error {
		if err := lockPublishingUser(ctx, tx, v.UserID); err != nil {
			return err
		}
		used, err := libraryBytes(ctx, tx, v.UserID)
		if err != nil {
			return err
		}
		if used+v.FileSize > FreeLibraryBytes {
			return ErrLibraryFull
		}
		return insertVideo(ctx, tx, v)
	})
}

func insertVideo(ctx context.Context, db querier, v *model.Video) error {
	return mapErr(db.QueryRow(ctx,
		`INSERT INTO videos (id, user_id, title, description, hashtags, filename, minio_object_key, file_size, status,flow_source,flow_channel,duration_sec)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'uploaded',$9,$10,$11) RETURNING `+videoCols,
		v.ID, v.UserID, v.Title, v.Description, v.Hashtags, v.Filename, v.MinioObjectKey, v.FileSize, v.FlowSource, v.FlowChannel, v.DurationSec).
		Scan(&v.ID, &v.UserID, &v.Title, &v.Description, &v.Hashtags, &v.Filename, &v.MinioObjectKey,
			&v.FileSize, &v.DurationSec, &v.ThumbnailKey, &v.Status, &v.CreatedAt))
}

func (s *Store) VideoByID(ctx context.Context, id uuid.UUID) (*model.Video, error) {
	return scanVideo(s.Pool.QueryRow(ctx, `SELECT `+videoCols+` FROM videos WHERE id = $1 AND archived_at IS NULL`, id))
}

func (s *Store) ScheduleVideo(ctx context.Context, id uuid.UUID) (*model.Video, error) {
	return scanVideo(s.Pool.QueryRow(ctx, `SELECT `+videoCols+` FROM videos WHERE id = $1`, id))
}

func (s *Store) VideosByUser(ctx context.Context, userID uuid.UUID) ([]*model.Video, error) {
	rows, err := s.Pool.Query(ctx,
		`SELECT `+videoCols+` FROM videos WHERE user_id = $1 AND archived_at IS NULL ORDER BY created_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*model.Video{}
	for rows.Next() {
		v, err := scanVideo(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// UpdateVideoMeta writes title, description and hashtags.
func (s *Store) UpdateVideoMeta(ctx context.Context, v *model.Video) error {
	_, err := s.Pool.Exec(ctx,
		`UPDATE videos SET title=$2, description=$3, hashtags=$4 WHERE id=$1`,
		v.ID, v.Title, v.Description, v.Hashtags)
	return err
}

// SetDurationIfNull stores the probed duration unless one is already set.
func (s *Store) SetDurationIfNull(ctx context.Context, id uuid.UUID, sec int) error {
	_, err := s.Pool.Exec(ctx, `UPDATE videos SET duration_sec=$2 WHERE id=$1 AND duration_sec IS NULL`, id, sec)
	return err
}

// SetThumbnailIfNull stores the thumbnail key unless one is already set.
func (s *Store) SetThumbnailIfNull(ctx context.Context, id uuid.UUID, key string) error {
	_, err := s.Pool.Exec(ctx, `UPDATE videos SET thumbnail_key=$2 WHERE id=$1 AND thumbnail_key IS NULL`, id, key)
	return err
}

func (s *Store) SetVideoStatus(ctx context.Context, id uuid.UUID, status string) error {
	_, err := s.Pool.Exec(ctx, `UPDATE videos SET status=$2 WHERE id=$1`, id, status)
	return err
}

// SaveVideoDuration overwrites the probed duration (publisher fills it lazily).
func (s *Store) SaveVideoDuration(ctx context.Context, id uuid.UUID, sec int) error {
	_, err := s.Pool.Exec(ctx, `UPDATE videos SET duration_sec=$2 WHERE id=$1`, id, sec)
	return err
}

func (s *Store) DeleteVideo(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM videos WHERE id = $1`, id)
	return mapErr(err)
}

// VideoKeysByUser lists the MinIO object keys (video + thumbnail) of a user.
func (s *Store) VideoKeysByUser(ctx context.Context, userID uuid.UUID) ([]string, error) {
	rows, err := s.Pool.Query(ctx,
		`SELECT minio_object_key, thumbnail_key FROM videos WHERE user_id = $1`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var keys []string
	for rows.Next() {
		var k string
		var t *string
		if err := rows.Scan(&k, &t); err != nil {
			return nil, err
		}
		keys = append(keys, k)
		if t != nil {
			keys = append(keys, *t)
		}
	}
	return keys, rows.Err()
}
