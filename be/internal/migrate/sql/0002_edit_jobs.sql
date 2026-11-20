-- AI video editor: one row per edit job. The job walks through stages (pre -> gpu -> post),
-- see EDITOR.md. `work_key` is the object produced by the previous stage (NULL = the source video).
CREATE TABLE edit_jobs (
    id               uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          uuid          NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    video_id         uuid          NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    output_video_id  uuid          REFERENCES videos(id) ON DELETE SET NULL,
    title            varchar(150)  NOT NULL,
    spec             jsonb         NOT NULL,
    stage            varchar(8)    NOT NULL,
    status           varchar(16)   NOT NULL DEFAULT 'queued',
    progress         integer       NOT NULL DEFAULT 0,
    message          varchar(256),
    error            varchar(2048),
    work_key         varchar(1024),
    worker_id        varchar(128),
    attempts         integer       NOT NULL DEFAULT 0,
    lease_expires_at timestamptz,
    created_at       timestamptz   NOT NULL DEFAULT now(),
    finished_at      timestamptz,
    CONSTRAINT ck_edit_jobs_stage  CHECK (stage IN ('pre', 'gpu', 'post')),
    CONSTRAINT ck_edit_jobs_status CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled'))
);
CREATE INDEX ix_edit_jobs_user_created ON edit_jobs (user_id, created_at DESC);
CREATE INDEX ix_edit_jobs_queue ON edit_jobs (status, stage, created_at);
