ALTER TABLE publishing_api_usage ADD COLUMN free_tier boolean NOT NULL DEFAULT false;

-- Short-lived dispatch history survives deletion or reconnection of a channel.
-- A provider attempt can consume platform quota even when publication fails.
CREATE TABLE publishing_attempts (
    platform text NOT NULL,
    channel_hash bytea NOT NULL,
    user_id uuid NOT NULL,
    attempted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX publishing_attempts_time ON publishing_attempts(platform, attempted_at);
CREATE INDEX schedules_channel_time ON schedules(account_id, scheduled_at);
