-- YouTube publishing: accounts and schedules get a platform. Existing rows are TikTok.
-- For YouTube accounts tiktok_username holds the channel id and tiktok_nickname the channel title.
ALTER TABLE tiktok_accounts
    ADD COLUMN platform varchar(16) NOT NULL DEFAULT 'tiktok',
    ADD CONSTRAINT ck_accounts_platform CHECK (platform IN ('tiktok', 'youtube'));

ALTER TABLE schedules
    ADD COLUMN platform                 varchar(16)  NOT NULL DEFAULT 'tiktok',
    ADD COLUMN youtube_title            varchar(100),
    ADD COLUMN youtube_description      text,
    ADD COLUMN youtube_tags             text[]       NOT NULL DEFAULT '{}',
    ADD COLUMN youtube_privacy          varchar(16),
    ADD COLUMN youtube_made_for_kids    boolean      NOT NULL DEFAULT false,
    ADD COLUMN youtube_category_id      varchar(8)   NOT NULL DEFAULT '22',
    ADD COLUMN youtube_video_id         varchar(64),
    ADD COLUMN youtube_session_uri      varchar(2048),
    ADD COLUMN youtube_offset           bigint       NOT NULL DEFAULT 0,
    ADD COLUMN youtube_privacy_actual   varchar(16),
    ADD CONSTRAINT ck_schedules_platform CHECK (platform IN ('tiktok', 'youtube'));
