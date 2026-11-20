-- Runtime LLM switch for the editor planner (terex panel tab "AI", scope "quedula").
CREATE TABLE llm_settings (
    scope            text PRIMARY KEY,
    provider         text        NOT NULL,
    openrouter_model text        NOT NULL DEFAULT '',
    anthropic_model  text        NOT NULL DEFAULT '',
    effort           text        NOT NULL DEFAULT '',
    updated_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE edit_plan_usage ADD COLUMN provider text NOT NULL DEFAULT 'openrouter';
ALTER TABLE edit_plan_usage ADD COLUMN ok boolean NOT NULL DEFAULT true;
