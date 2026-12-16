-- Existing keys have no historical per-key request attribution. Null timestamps
-- distinguish "not observed since migration" from the issue date.
ALTER TABLE publishing_api_keys
    ADD COLUMN first_used_at timestamptz,
    ADD COLUMN last_used_at timestamptz,
    ADD COLUMN requests_today bigint NOT NULL DEFAULT 0,
    ADD COLUMN requests_total bigint NOT NULL DEFAULT 0;
