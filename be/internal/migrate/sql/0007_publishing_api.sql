ALTER TABLE users ADD COLUMN ltid_subject uuid UNIQUE;
ALTER TABLE schedules ADD COLUMN product_version bigint NOT NULL DEFAULT 0;
ALTER TABLE schedules ADD COLUMN via_api boolean NOT NULL DEFAULT false;

CREATE TABLE publishing_api_keys (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL,
    prefix text NOT NULL,
    token_hash text NOT NULL UNIQUE,
    product_version bigint NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz
);
CREATE INDEX publishing_api_keys_user_idx ON publishing_api_keys(user_id);

CREATE TABLE publishing_api_accounts (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES tiktok_accounts(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, account_id)
);

-- A deleted source file or disconnected channel must not erase spent quota.
CREATE TABLE publishing_api_usage (
    schedule_id uuid PRIMARY KEY,
    user_id uuid NOT NULL,
    period_id uuid NOT NULL,
    request_key text NOT NULL,
    request_hash text NOT NULL,
    state text NOT NULL CHECK (state IN ('reserved', 'spent', 'released')),
    UNIQUE (user_id, request_key)
);
CREATE INDEX publishing_api_usage_period_idx ON publishing_api_usage(period_id, state);

CREATE FUNCTION release_unused_publishing_api_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status = 'publishing' AND OLD.init_sent_at IS NOT NULL THEN
        RAISE EXCEPTION 'Publishing is still in progress' USING ERRCODE = '55000';
    END IF;
    IF OLD.init_sent_at IS NULL AND OLD.status NOT IN ('published', 'unconfirmed') THEN
        UPDATE publishing_api_usage SET state = 'released'
         WHERE schedule_id = OLD.id AND state = 'reserved';
    END IF;
    RETURN OLD;
END;
$$;
CREATE TRIGGER release_unused_publishing_api_reservation
    AFTER DELETE ON schedules FOR EACH ROW WHEN (OLD.via_api)
    EXECUTE FUNCTION release_unused_publishing_api_reservation();
