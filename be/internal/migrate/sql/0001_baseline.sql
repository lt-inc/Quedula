-- Baseline: the schema as left by the Python/Alembic migrations 0001..0010.
-- On an existing database (alembic_version = '0010') this file is NOT executed;
-- the runner just records it as applied. New schema changes go to 0002_*.sql, ...

CREATE TABLE users (
    id             uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
    email          varchar(255) NOT NULL,
    name           varchar(255),
    password_hash  varchar(255),
    is_active      boolean      NOT NULL DEFAULT true,
    email_verified boolean      NOT NULL DEFAULT false,
    created_at     timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT uq_users_email UNIQUE (email)
);

CREATE TABLE tiktok_accounts (
    id                     uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                uuid          NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tiktok_username        varchar(255)  NOT NULL,
    tiktok_nickname        varchar(255),
    avatar_url             varchar(2048),
    avatar_key             varchar(1024),
    access_token           varchar(4096) NOT NULL,
    refresh_token          varchar(4096) NOT NULL,
    token_expires_at       timestamptz   NOT NULL,
    privacy_level_options  jsonb         NOT NULL DEFAULT '{}',
    max_video_duration_sec integer,
    comment_disabled       boolean       NOT NULL DEFAULT false,
    duet_disabled          boolean       NOT NULL DEFAULT false,
    stitch_disabled        boolean       NOT NULL DEFAULT false,
    can_post               boolean       NOT NULL DEFAULT true,
    can_post_reason        varchar(512),
    created_at             timestamptz   NOT NULL DEFAULT now(),
    updated_at             timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX ix_tiktok_accounts_user_id ON tiktok_accounts (user_id);

CREATE TABLE videos (
    id               uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          uuid          NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title            varchar(150)  NOT NULL,
    description      varchar(4096),
    hashtags         varchar(2048),
    filename         varchar(512)  NOT NULL,
    minio_object_key varchar(1024) NOT NULL,
    file_size        bigint        NOT NULL,
    duration_sec     integer,
    thumbnail_key    varchar(1024),
    status           varchar(32)   NOT NULL DEFAULT 'uploaded',
    created_at       timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX ix_videos_user_id ON videos (user_id);

CREATE TABLE schedules (
    id                       uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
    video_id                 uuid          NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    account_id               uuid          NOT NULL REFERENCES tiktok_accounts(id) ON DELETE CASCADE,
    user_id                  uuid          NOT NULL,
    scheduled_at             timestamptz   NOT NULL,
    privacy_level            varchar(64)   NOT NULL DEFAULT 'PUBLIC_TO_EVERYONE',
    disable_comments         boolean       NOT NULL DEFAULT false,
    disable_duet             boolean       NOT NULL DEFAULT false,
    disable_stitch           boolean       NOT NULL DEFAULT false,
    brand_content_toggle     boolean       NOT NULL DEFAULT false,
    brand_organic_toggle     boolean       NOT NULL DEFAULT false,
    caption                  varchar(4096),
    status                   varchar(32)   NOT NULL DEFAULT 'pending',
    lease_expires_at         timestamptz,
    publish_started_at       timestamptz,
    init_sent_at             timestamptz,
    media_token              varchar(128),
    media_token_expires_at   timestamptz,
    tiktok_publish_id        varchar(512),
    error_message            varchar(4096),
    published_at             timestamptz,
    created_at               timestamptz   NOT NULL DEFAULT now(),
    CONSTRAINT uq_schedules_media_token UNIQUE (media_token),
    CONSTRAINT fk_schedules_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX ix_schedules_video_id ON schedules (video_id);
CREATE INDEX ix_schedules_account_id ON schedules (account_id);
CREATE INDEX ix_schedules_user_id ON schedules (user_id);
CREATE INDEX ix_schedules_status_scheduled_at ON schedules (status, scheduled_at);

-- Used for both e-mail verification (24h TTL) and password reset (15 min TTL).
CREATE TABLE password_reset_tokens (
    id         uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash varchar(128) NOT NULL,
    expires_at timestamptz  NOT NULL,
    used_at    timestamptz,
    created_at timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT password_reset_tokens_token_hash_key UNIQUE (token_hash)
);
CREATE INDEX ix_password_reset_tokens_user_id ON password_reset_tokens (user_id);
