package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/lt-inc/naebalus/be/internal/config"
	"github.com/lt-inc/naebalus/be/internal/ltid"
	"github.com/lt-inc/naebalus/be/internal/migrate"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
	"github.com/lt-inc/naebalus/be/internal/youtube"
)

func TestFlowReservation(t *testing.T) {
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
		acct := &model.TikTokAccount{UserID: user.ID, Platform: platform, CanPost: true, TikTokUsername: uuid.NewString(),
			PrivacyLevelOptions: []byte("{}"), TokenExpiresAt: now.Add(time.Hour)}
		must(st.InsertAccount(ctx, acct))
	}
	accts, err := st.AccountsByUser(ctx, user.ID)
	must(err)
	must(st.ReplaceAPIAccounts(ctx, user.ID, []uuid.UUID{accts[0].ID, accts[1].ID}, 2))
	video := &model.Video{ID: uuid.New(), UserID: user.ID, Title: "fixture", Filename: "fixture.mp4", MinioObjectKey: "fixture.mp4"}
	must(st.InsertVideo(ctx, video))

	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"product":"quedula","user_id":"%s","period_id":"%s","starts_at":"2020-01-01T00:00:00Z","ends_at":"2099-01-01T00:00:00Z","account_limit":2,"publication_limit":2}`, *user.LtIDSubject, user.ID)
	}))
	defer mock.Close()
	srv := &Server{store: st, ltid: ltid.New(config.Config{LtidInternalURL: mock.URL, LtidClientSecret: "fixture"}), yt: youtube.NewClient("id", "secret", "")}
	var youtubeID uuid.UUID
	for _, a := range accts {
		if a.Platform == model.PlatformYouTube {
			youtubeID = a.ID
		}
	}
	post := func(handler userHandler, body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		must(handler(w, httptest.NewRequest("POST", "/", strings.NewReader(body)), user))
		return w
	}
	response := post(srv.newFlow, fmt.Sprintf(`{"name":"fixture","source":"uploads","account":"%s","privacy":"private","kids":false,"zone":"UTC","days":[0,1,2,3,4,5,6],"slots":["12:00"]}`, youtubeID))
	var flow struct{ ID uuid.UUID }
	must(json.Unmarshal(response.Body.Bytes(), &flow))
	post(srv.flowAction, fmt.Sprintf(`{"action":"add","id":"%s","videos":["%s"]}`, flow.ID, video.ID))
	second := &model.Video{ID: uuid.New(), UserID: user.ID, Title: "second", Filename: "second.mp4", MinioObjectKey: "second.mp4", FlowSource: "uploads"}
	must(st.InsertVideo(ctx, second))
	_, err = pool.Exec(ctx, "UPDATE flow_items SET due=now() WHERE flow_id=$1", flow.ID)
	must(err)
	post(srv.flowAction, fmt.Sprintf(`{"action":"pause","id":"%s"}`, flow.ID))
	srv.processFlow(ctx)
	var count int
	must(pool.QueryRow(ctx, "SELECT count(*) FROM schedules WHERE user_id=$1", user.ID).Scan(&count))
	if count != 0 {
		t.Fatal("paused flow issued a reservation")
	}
	post(srv.flowAction, fmt.Sprintf(`{"action":"resume","id":"%s"}`, flow.ID))
	for i := 0; i < 3; i++ {
		srv.processFlow(ctx)
	}
	snapshot := post(srv.flows, "")
	var n, distinct int
	must(pool.QueryRow(ctx, "SELECT count(*),count(DISTINCT scheduled_at) FROM schedules WHERE user_id=$1 AND via_api", user.ID).Scan(&n, &distinct))
	if n != 2 || distinct != 2 {
		t.Fatalf("expected two distinct slots: %s", snapshot.Body)
	}
}
