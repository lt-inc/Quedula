// Package migrate applies embedded SQL migrations.
//
// History: the schema used to be managed by Alembic (0001..0010). The baseline file
// 0001_baseline.sql reproduces that schema for fresh databases. A database that is
// already at Alembic revision 0010 is adopted without running the baseline.
package migrate

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed sql/*.sql
var files embed.FS

const (
	baselineVersion = "0001_baseline"
	// Alembic revision the baseline is equivalent to.
	alembicBaselineRevision = "0010"
	// Arbitrary constant: serialises concurrent migrators (e.g. a rolling update).
	advisoryLockID = 7270001
)

type migration struct {
	version string
	sql     string
}

func load() ([]migration, error) {
	entries, err := fs.ReadDir(files, "sql")
	if err != nil {
		return nil, err
	}
	var out []migration
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".sql") {
			continue
		}
		b, err := files.ReadFile("sql/" + e.Name())
		if err != nil {
			return nil, err
		}
		out = append(out, migration{version: strings.TrimSuffix(e.Name(), ".sql"), sql: string(b)})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].version < out[j].version })
	return out, nil
}

// Up applies all pending migrations.
func Up(ctx context.Context, pool *pgxpool.Pool) error {
	migs, err := load()
	if err != nil {
		return err
	}
	// A dedicated connection: the advisory lock is per-session.
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()

	if _, err := conn.Exec(ctx, "SELECT pg_advisory_lock($1)", advisoryLockID); err != nil {
		return fmt.Errorf("migrate: lock: %w", err)
	}
	defer func() {
		// Use a fresh context: ctx may already be cancelled on shutdown.
		_, _ = conn.Exec(context.Background(), "SELECT pg_advisory_unlock($1)", advisoryLockID)
	}()

	if _, err := conn.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
		version    text        PRIMARY KEY,
		applied_at timestamptz NOT NULL DEFAULT now()
	)`); err != nil {
		return fmt.Errorf("migrate: create schema_migrations: %w", err)
	}

	applied := map[string]bool{}
	rows, err := conn.Query(ctx, "SELECT version FROM schema_migrations")
	if err != nil {
		return err
	}
	for rows.Next() {
		var v string
		if err := rows.Scan(&v); err != nil {
			rows.Close()
			return err
		}
		applied[v] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}

	if len(applied) == 0 {
		adopted, err := adoptAlembic(ctx, conn)
		if err != nil {
			return err
		}
		if adopted {
			applied[baselineVersion] = true
		}
	}

	for _, m := range migs {
		if applied[m.version] {
			continue
		}
		slog.Info("applying migration", "version", m.version)
		if err := apply(ctx, conn, m); err != nil {
			return fmt.Errorf("migrate: %s: %w", m.version, err)
		}
	}
	return nil
}

func apply(ctx context.Context, conn *pgxpool.Conn, m migration) error {
	tx, err := conn.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	if _, err := tx.Exec(ctx, m.sql); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, "INSERT INTO schema_migrations (version) VALUES ($1)", m.version); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// adoptAlembic marks the baseline as applied when the database was created by the
// Python service. It refuses to guess when Alembic is at some other revision.
func adoptAlembic(ctx context.Context, conn *pgxpool.Conn) (bool, error) {
	var exists bool
	if err := conn.QueryRow(ctx,
		"SELECT to_regclass('public.alembic_version') IS NOT NULL").Scan(&exists); err != nil {
		return false, err
	}
	if !exists {
		return false, nil
	}
	var rev string
	err := conn.QueryRow(ctx, "SELECT version_num FROM alembic_version LIMIT 1").Scan(&rev)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if rev != alembicBaselineRevision {
		return false, fmt.Errorf(
			"migrate: database is at Alembic revision %q, expected %q: "+
				"upgrade it with the last Python image (alembic upgrade head) before deploying the Go service",
			rev, alembicBaselineRevision)
	}
	if _, err := conn.Exec(ctx,
		"INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING", baselineVersion); err != nil {
		return false, err
	}
	slog.Info("adopted existing Alembic database", "revision", rev)
	return true, nil
}
