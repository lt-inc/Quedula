package store

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/model"
)

const editJobCols = editJobPrefix + "spec" + editJobSuffix
const editJobPrefix = "id, user_id, video_id, output_video_id, title, "
const editJobSuffix = `, stage, status, progress, message,
	error, work_key, worker_id, attempts, lease_expires_at, created_at, finished_at`

func scanEditJob(row interface{ Scan(...any) error }) (*model.EditJob, error) {
	var j model.EditJob
	err := row.Scan(&j.ID, &j.UserID, &j.VideoID, &j.OutputVideoID, &j.Title, &j.Spec, &j.Stage, &j.Status,
		&j.Progress, &j.Message, &j.Error, &j.WorkKey, &j.WorkerID, &j.Attempts, &j.LeaseExpiresAt,
		&j.CreatedAt, &j.FinishedAt)
	if err != nil {
		return nil, mapErr(err)
	}
	return &j, nil
}

// MaxEditJobAttempts is how many times a stage is retried after its worker disappears.
const MaxEditJobAttempts = 3

func (s *Store) InsertEditJob(ctx context.Context, j *model.EditJob) error {
	row := s.Pool.QueryRow(ctx,
		`INSERT INTO edit_jobs (user_id, video_id, title, spec, stage) VALUES ($1,$2,$3,$4,$5)
		 RETURNING `+editJobCols, j.UserID, j.VideoID, j.Title, j.Spec, j.Stage)
	got, err := scanEditJob(row)
	if err != nil {
		return err
	}
	*j = *got
	return nil
}

func (s *Store) EditJobByID(ctx context.Context, id uuid.UUID) (*model.EditJob, error) {
	return scanEditJob(s.Pool.QueryRow(ctx, `SELECT `+editJobCols+` FROM edit_jobs WHERE id=$1`, id))
}

func (s *Store) EditJobsByUser(ctx context.Context, userID uuid.UUID, limit int) ([]*model.EditJob, error) {
	rows, err := s.Pool.Query(ctx,
		// Do not transfer every full-size clip background on each history poll.
		`SELECT `+editJobPrefix+`spec - 'clip_frame'`+editJobSuffix+` FROM edit_jobs WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2`, userID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*model.EditJob{}
	for rows.Next() {
		j, err := scanEditJob(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, j)
	}
	return out, rows.Err()
}

// ClaimEditJob leases the oldest queued job whose stage is in stages.
func (s *Store) ClaimEditJob(ctx context.Context, stages []string, workerID string, lease time.Duration) (*model.EditJob, error) {
	row := s.Pool.QueryRow(ctx,
		`UPDATE edit_jobs SET status='running', worker_id=$2, attempts=attempts+1,
		        lease_expires_at=now()+$3::interval, message=NULL
		 WHERE id = (SELECT id FROM edit_jobs WHERE status='queued' AND stage = ANY($1)
		             ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
		 RETURNING `+editJobCols, stages, workerID, lease.String())
	return scanEditJob(row)
}

// TouchEditJob records progress and extends the lease. ErrNotFound means the job was
// cancelled or is no longer running for this worker.
func (s *Store) TouchEditJob(ctx context.Context, id uuid.UUID, workerID string, progress int, message string, lease time.Duration) error {
	tag, err := s.Pool.Exec(ctx,
		`UPDATE edit_jobs SET progress=GREATEST(progress,$3), message=NULLIF($4,''), lease_expires_at=now()+$5::interval
		 WHERE id=$1 AND status='running' AND worker_id=$2`, id, workerID, progress, message, lease.String())
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// AdvanceEditJob moves a running job to its next stage and queues it again.
func (s *Store) AdvanceEditJob(ctx context.Context, id uuid.UUID, workerID, nextStage, workKey string, progress int) error {
	tag, err := s.Pool.Exec(ctx,
		`UPDATE edit_jobs SET stage=$3, work_key=$4, status='queued', progress=GREATEST(progress,$5), message=NULL,
		        attempts=0, worker_id=NULL, lease_expires_at=NULL
		 WHERE id=$1 AND status='running' AND worker_id=$2`, id, workerID, nextStage, workKey, progress)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// FinishEditJob marks a running job done and links its result video.
func (s *Store) FinishEditJob(ctx context.Context, id uuid.UUID, workerID string, outputVideoID uuid.UUID) error {
	tag, err := s.Pool.Exec(ctx,
		`UPDATE edit_jobs SET status='done', progress=100, message=NULL, output_video_id=$3, finished_at=now(),
		        lease_expires_at=NULL
		 WHERE id=$1 AND status='running' AND worker_id=$2`, id, workerID, outputVideoID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// FailEditJob marks a running job failed. It is a no-op for cancelled/finished jobs.
func (s *Store) FailEditJob(ctx context.Context, id uuid.UUID, workerID, msg string) error {
	if len(msg) > 2000 {
		msg = msg[:2000]
	}
	_, err := s.Pool.Exec(ctx,
		`UPDATE edit_jobs SET status='failed', error=$3, message=NULL, finished_at=now(), lease_expires_at=NULL
		 WHERE id=$1 AND status='running' AND worker_id=$2`, id, workerID, msg)
	return err
}

// RequeueStuckEditJobs returns jobs with an expired lease to the queue, or fails them
// after MaxEditJobAttempts. It reports how many jobs were requeued and failed.
func (s *Store) RequeueStuckEditJobs(ctx context.Context) (requeued, failed int, err error) {
	tag, err := s.Pool.Exec(ctx,
		`UPDATE edit_jobs SET status='queued', worker_id=NULL, lease_expires_at=NULL, message='Повторная попытка…'
		 WHERE status='running' AND lease_expires_at < now() AND attempts < $1`, MaxEditJobAttempts)
	if err != nil {
		return 0, 0, err
	}
	requeued = int(tag.RowsAffected())
	tag, err = s.Pool.Exec(ctx,
		`UPDATE edit_jobs SET status='failed', error='Воркер перестал отвечать', message=NULL, finished_at=now(),
		        lease_expires_at=NULL
		 WHERE status='running' AND lease_expires_at < now() AND attempts >= $1`, MaxEditJobAttempts)
	if err != nil {
		return requeued, 0, err
	}
	return requeued, int(tag.RowsAffected()), nil
}

// DeleteEditJob removes a job (this also cancels it: its worker's next call gets ErrNotFound).
func (s *Store) DeleteEditJob(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM edit_jobs WHERE id=$1`, id)
	return err
}

// CountActiveEditJobs counts a user's queued or running jobs.
func (s *Store) CountActiveEditJobs(ctx context.Context, userID uuid.UUID) (int, error) {
	var n int
	err := s.Pool.QueryRow(ctx,
		`SELECT count(*) FROM edit_jobs WHERE user_id=$1 AND status IN ('queued','running')`, userID).Scan(&n)
	return n, err
}
