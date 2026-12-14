package store

import (
	"context"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Only remove files after a confirmed publication and a full grace period.
// A second statement after locking sees inserts that committed while acquiring the lock.
func (s *Store) ArchiveExpired(ctx context.Context) error {
	return s.InTx(ctx, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT v.id FROM videos v JOIN automation_settings a ON a.user_id=v.user_id
 WHERE v.archived_at IS NULL AND a.retention_days>0
 AND GREATEST(a.enabled_at,(SELECT max(published_at) FROM schedules WHERE video_id=v.id))
     <= now()-a.retention_days*interval '1 day'
 AND EXISTS(SELECT 1 FROM schedules WHERE video_id=v.id AND status='published' AND published_at IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM schedules WHERE video_id=v.id AND status NOT IN ('published','cancelled'))
 AND NOT EXISTS(SELECT 1 FROM flow_items i WHERE i.video_id=v.id AND i.state<>'scheduled')
 AND NOT EXISTS(SELECT 1 FROM edit_jobs j WHERE j.user_id=v.user_id AND j.status IN ('queued','running'))
 ORDER BY v.created_at LIMIT 50 FOR UPDATE OF v,a SKIP LOCKED`)
		if err != nil {
			return err
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
		if err != nil || len(ids) == 0 {
			return err
		}
		_, err = tx.Exec(ctx, `WITH archived AS (
 UPDATE videos v SET archived_at=now() WHERE v.id=ANY($1)
 AND NOT EXISTS(SELECT 1 FROM schedules WHERE video_id=v.id AND status NOT IN ('published','cancelled'))
 AND NOT EXISTS(SELECT 1 FROM flow_items i WHERE i.video_id=v.id AND i.state<>'scheduled')
 AND NOT EXISTS(SELECT 1 FROM edit_jobs j WHERE j.user_id=v.user_id AND j.status IN ('queued','running'))
 RETURNING minio_object_key,thumbnail_key)
 INSERT INTO media_removals(object_key)
 SELECT minio_object_key FROM archived UNION SELECT thumbnail_key FROM archived WHERE thumbnail_key IS NOT NULL
 ON CONFLICT DO NOTHING`, ids)
		return err
	})
}
