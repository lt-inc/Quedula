package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/lt-inc/naebalus/be/internal/config"
	"github.com/lt-inc/naebalus/be/internal/ltid"
	"github.com/lt-inc/naebalus/be/internal/migrate"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
)

func signedUsageRequest(id uuid.UUID, secret string, now time.Time) *http.Request {
	path := "/internal/ltid/users/" + id.String() + "/usage"
	r := httptest.NewRequest(http.MethodGet, path, nil)
	ts := strconv.FormatInt(now.Unix(), 10)
	mac := hmac.New(sha256.New, []byte(secret))
	fmt.Fprintf(mac, "GET\n%s\n%s", path, ts)
	r.Header.Set("X-LtID-Timestamp", ts)
	r.Header.Set("X-LtID-Signature", hex.EncodeToString(mac.Sum(nil)))
	return r
}

func TestUsageSignatureScope(t *testing.T) {
	now := time.Now()
	r := signedUsageRequest(uuid.New(), "fixture", now)
	if !validUsageSignature(r, "fixture", now) || validUsageSignature(r, "", now) ||
		validUsageSignature(r, "wrong", now) || validUsageSignature(r, "fixture", now.Add(61*time.Second)) ||
		validUsageSignature(r, "fixture", now.Add(-61*time.Second)) {
		t.Fatal("invalid secret or time validation")
	}
	r.Method = http.MethodHead
	if validUsageSignature(r, "fixture", now) {
		t.Fatal("accepted incorrect method")
	}
	r.Method = http.MethodGet
	r.URL.Path = signedUsageRequest(uuid.New(), "fixture", now).URL.Path
	if validUsageSignature(r, "fixture", now) {
		t.Fatal("accepted another subject's signature")
	}
}

func TestPublishingUsageAndSharedDailyLimit(t *testing.T) {
	dsn := os.Getenv("QUEDULA_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set QUEDULA_TEST_DATABASE_URL to a disposable PostgreSQL database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	pool, err := pgxpool.New(ctx, dsn)
	must(err)
	defer pool.Close()
	must(migrate.Up(ctx, pool))
	st := store.New(pool)
	subject := uuid.New()
	u, err := st.CreateLtIDUser(ctx, subject, uuid.NewString()+"@example.test")
	must(err)
	defer pool.Exec(context.Background(), "DELETE FROM users WHERE id=$1", u.ID)
	const secret = "local-test-client"
	var disabled atomic.Bool
	var limit atomic.Int64
	limit.Store(5)
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/internal/products/quedula/users/"+subject.String() ||
			r.Header.Get("Authorization") != "Bearer "+secret || r.Header.Get("X-Client-Id") != "quedula" {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"product": "quedula", "user_id": subject,
			"api_daily_limit": limit.Load(), "api_disabled": disabled.Load()})
	}))
	defer auth.Close()
	cfg := &config.Config{LtidClientID: "quedula", LtidInternalURL: auth.URL, LtidClientSecret: secret}
	s := &Server{cfg: cfg, ltid: ltid.New(*cfg), store: st}
	handler := s.publishingAuthed(func(w http.ResponseWriter, _ *http.Request, _ *model.User) error {
		w.WriteHeader(http.StatusNoContent)
		return nil
	})
	issue := func() (string, store.PublishingKey) {
		raw := publishingKeyPrefix + strings.ReplaceAll(uuid.NewString()+uuid.NewString(), "-", "")
		key, err := st.CreatePublishingKey(ctx, u.ID, "test", raw[:12], keyHash(raw), 0)
		must(err)
		return raw, key
	}
	rawA, keyA := issue()
	rawB, _ := issue()
	request := func(raw string) int {
		r := httptest.NewRequest(http.MethodGet, "/v1/accounts", nil)
		r.Header.Set("Authorization", "Bearer "+raw)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w.Code
	}
	if request(rawA) != 204 {
		t.Fatal("valid key rejected")
	}
	disabled.Store(true)
	if request(rawB) != 403 {
		t.Fatal("disabled policy did not apply to the next request")
	}
	disabled.Store(false)
	var wg sync.WaitGroup
	var accepted, limited atomic.Int64
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			switch request([]string{rawA, rawB}[i%2]) {
			case 204:
				accepted.Add(1)
			case 429:
				limited.Add(1)
			}
		}()
	}
	wg.Wait()
	if accepted.Load() != 4 || limited.Load() != 12 {
		t.Fatalf("shared limit not enforced: accepted %d limited %d", accepted.Load(), limited.Load())
	}
	must(st.RevokePublishingKey(ctx, u.ID, keyA.ID))
	rawC, _ := issue()
	if request(rawA) != 401 || request(rawC) != 429 {
		t.Fatal("revocation or rotation bypassed daily limit")
	}
	_, err = pool.Exec(ctx, `INSERT INTO tiktok_accounts(user_id,platform,tiktok_username,tiktok_nickname,access_token,refresh_token,token_expires_at)
		VALUES($1,'youtube','fixture-id','Fixture TV','not-for-admin','not-for-admin',now()),
              ($1,'tiktok','fixture-handle','nickname','not-for-admin','not-for-admin',now())`, u.ID)
	must(err)
	_, err = pool.Exec(ctx, "INSERT INTO flow_links(user_id,version,channel_id,channel_name) VALUES($1,0,42,'public-test')", u.ID)
	must(err)
	internal := s.InternalHandler()
	read := func(id uuid.UUID, signer string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		internal.ServeHTTP(w, signedUsageRequest(id, signer, time.Now()))
		return w
	}
	if read(subject, "wrong").Code != 401 || read(uuid.New(), secret).Code != 404 {
		t.Fatal("wrong auth/unlinked status")
	}
	w := read(subject, secret)
	if w.Code != 200 || strings.Contains(w.Body.String(), rawA) || strings.Contains(w.Body.String(), keyHash(rawB)) ||
		strings.Contains(w.Body.String(), "not-for-admin") {
		t.Fatal("internal usage read failed or exposed credentials")
	}
	var summary store.PublishingActivity
	must(json.Unmarshal(w.Body.Bytes(), &summary))
	if summary.RequestsToday != 5 || len(summary.Keys) != 3 || len(summary.Channels) != 3 ||
		len(summary.Limits) != 2 || summary.Limits[0].Limit != 120 || summary.Limits[1].Limit != 3 {
		t.Fatal("dashboard counters or effective limits incorrect")
	}
	for _, channel := range summary.Channels {
		want := map[string]string{"youtube": "Fixture TV", "tiktok": "fixture-handle", "telegram": "public-test"}
		if channel.Name != want[channel.Platform] {
			t.Fatalf("unexpected channel: %+v", channel)
		}
	}
	for _, k := range summary.Keys {
		if k.ID == keyA.ID && (k.RevokedAt == nil || k.FirstUsedAt == nil || k.LastUsedAt == nil || k.RequestsTotal < 1) {
			t.Fatal("key history lost")
		}
	}
	_, err = pool.Exec(ctx, "UPDATE publishing_api_keys SET last_used_at=now()-interval '1 day' WHERE user_id=$1", u.ID)
	must(err)
	limit.Store(1)
	if request(rawC) != 204 || request(rawB) != 429 {
		t.Fatal("UTC rollover failed")
	}
	limit.Store(0)
	if request(rawB) != 204 {
		t.Fatal("removing custom cap failed")
	}
}
