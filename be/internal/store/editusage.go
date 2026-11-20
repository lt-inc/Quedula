package store

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/llmctl"
)

// PlanUsage is one OpenRouter call of the editor planner.
type PlanUsage struct {
	Provider         string
	Model            string
	PromptTokens     int
	CompletionTokens int
	CostUSD          float64
	OK               bool // false when the plan was rejected or the call failed (the money is spent anyway)
}

func (s *Store) InsertPlanUsage(ctx context.Context, userID uuid.UUID, videoID *uuid.UUID, u PlanUsage) error {
	_, err := s.Pool.Exec(ctx,
		`INSERT INTO edit_plan_usage (user_id, video_id, provider, model, prompt_tokens, completion_tokens, cost_usd, ok)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, userID, videoID, u.Provider, u.Model, u.PromptTokens, u.CompletionTokens, u.CostUSD, u.OK)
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

// LLMSettings returns the choice saved from the panel, or nil if it was never changed.
func (s *Store) LLMSettings(ctx context.Context, scope string) (*llmctl.Settings, error) {
	var v llmctl.Settings
	var at time.Time
	err := s.Pool.QueryRow(ctx,
		`SELECT provider, openrouter_model, anthropic_model, effort, updated_at FROM llm_settings WHERE scope=$1`, scope).
		Scan(&v.Provider, &v.OpenRouterModel, &v.AnthropicModel, &v.Effort, &at)
	if errors.Is(mapErr(err), ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	v.UpdatedAt = &at
	return &v, nil
}

func (s *Store) SaveLLMSettings(ctx context.Context, scope string, v llmctl.Settings) error {
	_, err := s.Pool.Exec(ctx,
		`INSERT INTO llm_settings (scope, provider, openrouter_model, anthropic_model, effort, updated_at)
		 VALUES ($1,$2,$3,$4,$5, now())
		 ON CONFLICT (scope) DO UPDATE SET provider=EXCLUDED.provider, openrouter_model=EXCLUDED.openrouter_model,
		   anthropic_model=EXCLUDED.anthropic_model, effort=EXCLUDED.effort, updated_at=now()`,
		scope, v.Provider, v.OpenRouterModel, v.AnthropicModel, v.Effort)
	return err
}

// PlanUsageRows aggregates the planner calls since the given time by UTC day, provider and model.
func (s *Store) PlanUsageRows(ctx context.Context, since time.Time) ([]llmctl.UsageRow, error) {
	rows, err := s.Pool.Query(ctx,
		`SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, provider, model,
		        count(*)::bigint, count(*) FILTER (WHERE NOT ok)::bigint,
		        COALESCE(sum(prompt_tokens),0)::bigint, COALESCE(sum(completion_tokens),0)::bigint,
		        COALESCE(sum(cost_usd),0)::float8, count(*) FILTER (WHERE cost_usd > 0)::bigint
		 FROM edit_plan_usage WHERE created_at >= $1
		 GROUP BY day, provider, model ORDER BY day, provider, model`, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []llmctl.UsageRow{}
	for rows.Next() {
		r := llmctl.UsageRow{Service: "quedula", Operation: "editor-plan"}
		if err := rows.Scan(&r.Day, &r.Provider, &r.Model, &r.Requests, &r.Failed,
			&r.InputTokens, &r.OutputTokens, &r.CostUSD, &r.PricedRequests); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}
