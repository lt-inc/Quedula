-- OpenRouter spend of the editor's text planner. Rows are created by /editor/plan without a job;
-- when a job is created for the same video, the user's unattached rows are attached to it, so the
-- job's cost = sum(cost_usd) of its rows.
CREATE TABLE edit_plan_usage (
    id                uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           uuid           NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    video_id          uuid           REFERENCES videos(id) ON DELETE CASCADE,
    job_id            uuid           REFERENCES edit_jobs(id) ON DELETE SET NULL,
    model             varchar(128)   NOT NULL,
    prompt_tokens     integer        NOT NULL DEFAULT 0,
    completion_tokens integer        NOT NULL DEFAULT 0,
    cost_usd          numeric(12, 6) NOT NULL DEFAULT 0,
    created_at        timestamptz    NOT NULL DEFAULT now()
);
CREATE INDEX ix_edit_plan_usage_pending ON edit_plan_usage (user_id, video_id) WHERE job_id IS NULL;
CREATE INDEX ix_edit_plan_usage_job ON edit_plan_usage (job_id);
