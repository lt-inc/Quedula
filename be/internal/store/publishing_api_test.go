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
	// Enforce rolling windows even when a client fills a gap out of order.
	free := access
	free.Free = true
	free.PublicationLimit = 120
	later := now.Add(8 * 24 * time.Hour)
	free.EndsAt = &later
	var tt, yt *model.TikTokAccount
	for _, a := range accts {
		if a.Platform == model.PlatformTikTok {
			tt = a
		} else {
			yt = a
		}
	}
	for i, h := range []int{25, 26, 28, 29, 30, 27, 49} {
		sc := makeSchedule(tt)
		sc.ScheduledAt = now.Add(time.Duration(h) * time.Hour)
		_, err := st.CreateAPISchedule(ctx, sc, free, uuid.NewString(), "test")
		if i == 5 {
			if !errors.Is(err, store.ErrTikTokWindow) {
				t.Fatalf("sixth TikTok post: %v", err)
			}
			continue
		}
		must(err)
	}
	for i := 0; i < 3; i++ {
		sc := makeSchedule(yt)
		sc.ScheduledAt = now.Add(72 * time.Hour)
		_, err := st.CreateAPISchedule(ctx, sc, free, uuid.NewString(), "test")
		if i == 2 {
			if !errors.Is(err, store.ErrYouTubeWindow) {
				t.Fatalf("third YouTube upload: %v", err)
			}
			break
		}
		must(err)
	}
	ids, err = st.ClaimDue(ctx, now.Add(80*time.Hour), 20, time.Hour)
	must(err)
	var ttCalls, ytCalls int
	for _, id := range ids {
		sc, err := st.ScheduleByID(ctx, id)
		must(err)
		if sc.Platform == model.PlatformTikTok {
			ttCalls++
			if ttCalls == 1 {
				_, err = pool.Exec(ctx, `INSERT INTO publishing_attempts(platform,channel_hash,user_id) VALUES('tiktok','other',$1)`, user.ID)
				must(err)
				if err := st.RecordPublishingAttempt(ctx, sc, tt, 1); !errors.Is(err, store.ErrCreatorCap) {
					t.Fatalf("creator cap: %v", err)
				}
			}
			err = st.RecordPublishingAttempt(ctx, sc, tt, 5)
			if ttCalls == 6 {
				if !errors.Is(err, store.ErrTikTokWindow) {
					t.Fatalf("late dispatch: %v", err)
				}
				continue
			}
		} else {
			ytCalls++
			if ytCalls == 1 {
				_, err = pool.Exec(ctx, `INSERT INTO publishing_attempts(platform,channel_hash,user_id)
 SELECT 'youtube',$1,gen_random_uuid() FROM generate_series(1,60)`, []byte(user.ID.String()))
				must(err)
				if err := st.RecordPublishingAttempt(ctx, sc, yt, 5); !errors.Is(err, store.ErrProjectQuota) {
					t.Fatalf("project cap: %v", err)
				}
				_, err = pool.Exec(ctx, `DELETE FROM publishing_attempts WHERE platform='youtube' AND channel_hash=$1`, []byte(user.ID.String()))
				must(err)
			}
			err = st.RecordPublishingAttempt(ctx, sc, yt, 5)
		}
		must(err)
	}
	if ttCalls != 6 || ytCalls != 2 {
		t.Fatalf("unexpected claims %d %d", ttCalls, ytCalls)
	}
	oversized := *video
	oversized.ID = uuid.New()
	oversized.FileSize = store.FreeLibraryBytes + 1
	if !errors.Is(st.InsertFreeAPIVideo(ctx, &oversized), store.ErrLibraryFull) {
		t.Fatal("oversized upload accepted")
	}
	_, err = pool.Exec(ctx, "DELETE FROM publishing_attempts WHERE user_id=$1", user.ID)
	must(err)
	must(st.DeleteUser(ctx, user.ID))
	_, err = pool.Exec(ctx, "DELETE FROM publishing_api_usage WHERE user_id=$1", user.ID)
	must(err)
}
