package store_test

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/lt-inc/naebalus/be/internal/migrate"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
)

func TestPublishingReservationLifecycle(t *testing.T) {
	dsn := os.Getenv("QUEDULA_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set QUEDULA_TEST_DATABASE_URL to a disposable PostgreSQL database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	cfg.MaxConns = 2
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(migrate.Up(ctx, pool))
	st := store.New(pool)
	user, err := st.CreateLtIDUser(ctx, uuid.New(), uuid.NewString()+"@example.test")
	must(err)
	now := time.Now()
	for _, platform := range []string{model.PlatformTikTok, model.PlatformYouTube} {
		acct := &model.TikTokAccount{UserID: user.ID, Platform: platform, TikTokUsername: uuid.NewString(),
			PrivacyLevelOptions: []byte("{}"), TokenExpiresAt: now.Add(time.Hour)}
		must(st.InsertAccount(ctx, acct))
	}
	accts, err := st.AccountsByUser(ctx, user.ID)
	must(err)
	must(st.ReplaceAPIAccounts(ctx, user.ID, []uuid.UUID{accts[0].ID, accts[1].ID}, 2))
	video := &model.Video{ID: uuid.New(), UserID: user.ID, Title: "fixture", Filename: "fixture.mp4", MinioObjectKey: "fixture.mp4"}
	must(st.InsertVideo(ctx, video))
	start, end, period := now.Add(-time.Hour), now.Add(time.Hour), uuid.New()
	access := model.ProductAccess{PeriodID: &period, StartsAt: &start, EndsAt: &end, PublicationLimit: 1, AccountLimit: 2}
	makeSchedule := func(a *model.TikTokAccount) *model.Schedule {
		return &model.Schedule{UserID: user.ID, VideoID: video.ID, AccountID: a.ID, Platform: a.Platform,
			ViaAPI: true, ScheduledAt: now.Add(time.Minute), PrivacyLevel: "SELF_ONLY"}
	}
	first := makeSchedule(accts[0])
	_, err = st.CreateAPISchedule(ctx, first, access, "one", "body")
	must(err)
	duplicate := makeSchedule(accts[0])
	replay, err := st.CreateAPISchedule(ctx, duplicate, access, "one", "body")
	must(err)
	if !replay || duplicate.ID != first.ID {
		t.Fatalf("unexpected replay: %v, %s", replay, duplicate.ID)
	}
	_, err = st.CreateAPISchedule(ctx, makeSchedule(accts[0]), access, "one", "different")
	if !errors.Is(err, store.ErrRequestKey) {
		t.Fatalf("changed replay: %v", err)
	}

	second := makeSchedule(accts[1])
	_, err = st.CreateAPISchedule(ctx, second, access, "two", "body")
	if !errors.Is(err, store.ErrPublishingLimit) {
		t.Fatalf("limit should include reservations: %v", err)
	}
	access.CredentialVersion = 1
	must(st.PauseObsoleteSchedules(ctx, user.ID, access))
	paused, err := st.ScheduleByID(ctx, first.ID)
	must(err)
	if paused.Status != model.StatusPaused {
		t.Fatalf("want paused, got %s", paused.Status)
	}
	must(st.CancelAPISchedule(ctx, first.ID))
	must(st.CancelAPISchedule(ctx, first.ID))
	second.ProductVersion = access.CredentialVersion
	_, err = st.CreateAPISchedule(ctx, second, access, "two", "body")
	must(err)
	ids, err := st.ClaimDue(ctx, now.Add(2*time.Minute), 10, time.Hour)
	must(err)
	if len(ids) != 1 || ids[0] != second.ID {
		t.Fatalf("claimed %v", ids)
	}
	claimed, err := st.ScheduleByID(ctx, second.ID)
	must(err)
	claimed.Status = model.StatusPublished
	must(st.FinishSchedule(ctx, claimed, &video.ID))
	_, err = st.CreateAPISchedule(ctx, makeSchedule(accts[0]), access, "three", "body")
	if !errors.Is(err, store.ErrPublishingLimit) {
		t.Fatalf("confirmed result did not spend its slot: %v", err)
	}

	reloadedVideo, err := st.VideoByID(ctx, video.ID)
	must(err)
	if reloadedVideo.Status != "uploaded" {
		t.Fatalf("posting changed media readiness: %s", reloadedVideo.Status)
	}
	must(st.DeleteUser(ctx, user.ID))
	_, err = pool.Exec(ctx, "DELETE FROM publishing_api_usage WHERE user_id=$1", user.ID)
	must(err)
}
