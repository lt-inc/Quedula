ALTER TABLE videos ADD COLUMN archived_at timestamptz;
CREATE TABLE automation_settings (
    user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    retention_days integer NOT NULL DEFAULT 0 CHECK(retention_days IN (0,7,14,30)),
    enabled_at timestamptz NOT NULL DEFAULT now(),
    hook_url text,
    hook_secret text,
    hook_version uuid NOT NULL DEFAULT gen_random_uuid(),
    last_delivery text
);

CREATE TABLE webhook_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES automation_settings ON DELETE CASCADE,
    hook_version uuid NOT NULL,
    payload jsonb NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    due timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhook_due ON webhook_events(due);

CREATE FUNCTION queue_schedule_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.via_api AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
        INSERT INTO webhook_events(user_id,hook_version,payload)
        SELECT NEW.user_id,hook_version,jsonb_build_object(
            'event','schedule.'||NEW.status,'schedule_id',NEW.id,'video_id',NEW.video_id,
            'account_id',NEW.account_id,'platform',NEW.platform,'status',NEW.status,
            'occurred_at',clock_timestamp(),'scheduled_at',NEW.scheduled_at)
        FROM automation_settings WHERE user_id=NEW.user_id AND hook_url IS NOT NULL;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER schedule_event AFTER INSERT OR UPDATE OF status ON schedules
FOR EACH ROW EXECUTE FUNCTION queue_schedule_event();

-- Serialize new work with archiving. Keep the metadata row for calendar history.
CREATE FUNCTION require_live_video() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bg text;
BEGIN
    PERFORM id FROM videos WHERE id=NEW.video_id AND archived_at IS NULL FOR KEY SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Source video has expired' USING ERRCODE='55000'; END IF;
    IF TG_TABLE_NAME='edit_jobs' THEN
        bg := NEW.spec #>> '{ai,remove_bg,background,video_id}';
        IF coalesce(bg,'')<>'' THEN
            PERFORM id FROM videos WHERE id=bg::uuid AND archived_at IS NULL FOR KEY SHARE;
            IF NOT FOUND THEN RAISE EXCEPTION 'Background has expired' USING ERRCODE='55000'; END IF;
        END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER live_schedule BEFORE INSERT ON schedules FOR EACH ROW EXECUTE FUNCTION require_live_video();
CREATE TRIGGER live_edit BEFORE INSERT ON edit_jobs FOR EACH ROW EXECUTE FUNCTION require_live_video();

CREATE TABLE media_removals (
    object_key text PRIMARY KEY,
    due timestamptz NOT NULL DEFAULT now()
);
