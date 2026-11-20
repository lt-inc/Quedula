package store

import (
	"context"

	"github.com/google/uuid"
)

// PlanUsage is one OpenRouter call of the editor planner.
type PlanUsage struct {
	Model            string
	PromptTokens     int
	CompletionTokens int
	CostUSD          float64
}

func (s *Store) InsertPlanUsage(ctx context.Context, userID uuid.UUID, videoID *uuid.UUID, u PlanUsage) error {
	_, err := s.Pool.Exec(ctx,
		`INSERT INTO edit_plan_usage (user_id, video_id, model, prompt_tokens, completion_tokens, cost_usd)
		 VALUES ($1,$2,$3,$4,$5,$6)`, userID, videoID, u.Model, u.PromptTokens, u.CompletionTokens, u.CostUSD)
	return err
}

// PendingPlanCost is the planner spend for a video that is not yet attached to a job.
func (s *Store) PendingPlanCost(ctx context.Context, userID, videoID uuid.UUID) (float64, error) {
	var c float64
	err := s.Pool.QueryRow(ctx,
		`SELECT COALESCE(SUM(cost_usd), 0)::float8 FROM edit_plan_usage
		 WHERE user_id=$1 AND video_id=$2 AND job_id IS NULL`, userID, videoID).Scan(&c)
	return c, err
}

// AttachPlanUsage assigns the user's unattached planner calls for the video to the job.
func (s *Store) AttachPlanUsage(ctx context.Context, userID, videoID, jobID uuid.UUID) error {
	_, err := s.Pool.Exec(ctx,
		`UPDATE edit_plan_usage SET job_id=$3 WHERE user_id=$1 AND video_id=$2 AND job_id IS NULL`,
		userID, videoID, jobID)
	return err
}

// JobCosts returns the total planner spend per job id (jobs without spend are absent).
func (s *Store) JobCosts(ctx context.Context, jobIDs []uuid.UUID) (map[uuid.UUID]float64, error) {
	out := map[uuid.UUID]float64{}
	if len(jobIDs) == 0 {
		return out, nil
	}
	rows, err := s.Pool.Query(ctx,
		`SELECT job_id, SUM(cost_usd)::float8 FROM edit_plan_usage WHERE job_id = ANY($1) GROUP BY job_id`, jobIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id uuid.UUID
		var c float64
		if err := rows.Scan(&id, &c); err != nil {
			return nil, err
		}
		out[id] = c
	}
	return out, rows.Err()
}
