-- A user's saved "looks": a colour grade and/or a custom ffmpeg effect (e.g. one the AI wrote)
-- that the user liked. Shown as chips in the editor and offered to the planner as examples.
CREATE TABLE edit_looks (
    id          uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        varchar(60)  NOT NULL,
    description varchar(300) NOT NULL DEFAULT '',
    look        jsonb        NOT NULL,
    created_at  timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT uq_edit_looks_user_name UNIQUE (user_id, name)
);
CREATE INDEX ix_edit_looks_user ON edit_looks (user_id, created_at DESC);
