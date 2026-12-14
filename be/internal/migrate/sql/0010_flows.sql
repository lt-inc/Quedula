CREATE TABLE flow_links (
 user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
 token_hash text UNIQUE, expires_at timestamptz, chat_id bigint UNIQUE,
 channel_id bigint UNIQUE, channel_name text, version bigint NOT NULL
);
CREATE TABLE posting_flows (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 account_id uuid NOT NULL REFERENCES tiktok_accounts ON DELETE CASCADE,
 name text NOT NULL, source text NOT NULL, channel_id bigint,
 zone text NOT NULL, days integer[] NOT NULL, slots text[] NOT NULL,
 privacy text NOT NULL, kids boolean NOT NULL, review boolean NOT NULL,
 version bigint NOT NULL, paused boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX flows_owner ON posting_flows(user_id,source);
CREATE TABLE flow_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 seq bigserial UNIQUE,
 flow_id uuid NOT NULL REFERENCES posting_flows ON DELETE CASCADE,
 video_id uuid NOT NULL REFERENCES videos ON DELETE CASCADE,
 state text NOT NULL CHECK(state IN ('review','ready','scheduled','error')),
 due timestamptz NOT NULL DEFAULT now(), lease uuid, detail text NOT NULL DEFAULT '',
 schedule_id uuid, UNIQUE(flow_id,video_id)
);
CREATE INDEX flow_ready ON flow_items(due) WHERE state='ready';
CREATE INDEX flow_video ON flow_items(video_id);
CREATE TRIGGER live_item BEFORE INSERT ON flow_items FOR EACH ROW EXECUTE FUNCTION require_live_video();
ALTER TABLE videos ADD COLUMN flow_source text NOT NULL DEFAULT '';
ALTER TABLE videos ADD COLUMN flow_channel bigint;
CREATE FUNCTION queue_flow_video() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO flow_items(flow_id,video_id,state,due)
 SELECT id,NEW.id,CASE WHEN review THEN 'review' ELSE 'ready' END,now()+interval '30 seconds'
 FROM posting_flows WHERE user_id=NEW.user_id AND NOT paused AND source=NEW.flow_source
 AND channel_id IS NOT DISTINCT FROM NEW.flow_channel;
 RETURN NEW;
END $$;
CREATE TRIGGER flow_upload AFTER INSERT ON videos FOR EACH ROW WHEN (NEW.flow_source <> '') EXECUTE FUNCTION queue_flow_video();
CREATE TABLE flow_bot_cursor(singleton boolean PRIMARY KEY CHECK(singleton), next_id bigint NOT NULL DEFAULT 0);
INSERT INTO flow_bot_cursor(singleton) VALUES(true);
