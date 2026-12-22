package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/lt-inc/naebalus/be/internal/media"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
)

// Only expose the publishing key's selected TikTok destinations.
func (s *Server) terexAccounts(w http.ResponseWriter, r *http.Request, u *model.User) error {
	req, _ := publicPublishingRequest(r)
	ids, err := s.store.APIAccountIDs(r.Context(), u.ID)
	if err != nil {
		return err
	}
	if len(ids) > req.access.AccountLimit {
		return publishingError(store.ErrAPIAccount)
	}
	selected := make(map[uuid.UUID]bool, len(ids))
	for _, id := range ids {
		selected[id] = true
	}
	accounts, err := s.store.AccountsByUser(r.Context(), u.ID)
	if err != nil {
		return err
	}
	out := []accountOut{}
	for _, a := range accounts {
		if selected[a.ID] && a.Platform == model.PlatformTikTok {
			out = append(out, toAccountOut(a))
		}
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 200, map[string]any{"owner_id": u.ID, "email": u.Email, "accounts": out})
	return nil
}

// Read-only recovery after a schedule POST lost its response. A miss does
// not prove that the original transaction cannot still commit.
func (s *Server) terexLookup(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var id uuid.UUID
	err := s.store.Pool.QueryRow(r.Context(), `SELECT schedule_id FROM publishing_api_usage WHERE user_id=$1 AND request_key=$2`, u.ID, r.PathValue("key")).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return httpErr(404, "Unknown submission")
	}
	if err != nil {
		return err
	}
	return s.writeSchedule(w, r, id, 200)
}

// Pull only signed objects from the Terex media origin. Never forward the
// publishing key, follow redirects, or log transport errors containing the URL.
func (s *Server) terexVideo(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var body struct {
		URL     string    `json:"url"`
		SHA     string    `json:"sha256"`
		Size    int64     `json:"size"`
		Account uuid.UUID `json:"account_id"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	req, _ := publicPublishingRequest(r)
	ctx := r.Context()
	ok, err := s.store.APIAccountAllowed(ctx, u.ID, body.Account, req.access.AccountLimit)
	if err != nil {
		return err
	}
	if !ok {
		return publishingError(store.ErrAPIAccount)
	}
	account, err := s.ownedAccount(ctx, body.Account, u)
	if err != nil {
		return err
	}
	if account.Platform != model.PlatformTikTok {
		return unprocessable("TikTok account required")
	}
	signed, err := url.Parse(body.URL)
	if err != nil || signed.Scheme != "https" || signed.Host != "media.legendary-trio.me" || signed.User != nil || signed.Fragment != "" || signed.Query().Get("X-Amz-Signature") == "" {
		return unprocessable("Invalid media origin")
	}
	digest, err := hex.DecodeString(body.SHA)
	if err != nil || len(digest) != 32 || body.Size <= 0 || body.Size > maxUploadBytes {
		return unprocessable("Invalid media fingerprint")
	}
	// Repeated deliveries reuse the same owner's immutable bytes. Never enqueue
	// the import into automatic Quedula upload flows.
	id := uuid.NewSHA1(u.ID, append([]byte("terex-video:"), digest...))
	reply := func() { writeJSON(w, 200, map[string]any{"id": id}) }
	if v, e := s.store.VideoByID(ctx, id); e == nil && v.UserID == u.ID && v.FileSize == body.Size {
		reply()
		return nil
	} else if e != nil && !errors.Is(e, store.ErrNotFound) {
		return e
	}
	client := http.Client{Timeout: 10 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	get, err := http.NewRequestWithContext(ctx, http.MethodGet, signed.String(), nil)
	if err != nil {
		return unprocessable("Invalid media request")
	}
	resp, err := client.Do(get)
	if err != nil {
		return httpErr(502, "Media storage unavailable")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return httpErr(502, "Media download rejected")
	}
	f, err := os.CreateTemp("", "terex-*.mp4")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, h), io.LimitReader(resp.Body, body.Size+1))
	closeErr := f.Close()
	if err != nil || closeErr != nil {
		return httpErr(502, "Incomplete media transfer")
	}
	if n != body.Size || !strings.EqualFold(hex.EncodeToString(h.Sum(nil)), body.SHA) {
		return unprocessable("Media integrity check failed")
	}
	duration, err := media.ProbeDuration(ctx, f.Name())
	if err != nil {
		return unprocessable("Invalid video")
	}
	key := fmt.Sprintf("videos/%s/%s/terex.mp4", u.ID, uuid.New())
	if _, err = s.storage.UploadFile(ctx, key, f.Name(), "video/mp4"); err != nil {
		return err
	}
	v := &model.Video{ID: id, UserID: u.ID, Title: "Terex " + id.String()[:8], Filename: "terex.mp4", MinioObjectKey: key, FileSize: n, DurationSec: &duration}
	insert := s.store.InsertVideo
	if req.access.Free {
		insert = s.store.InsertFreeAPIVideo
	}
	if err = insert(ctx, v); err != nil {
		existing, e := s.store.VideoByID(ctx, id)
		if e == nil && existing.MinioObjectKey == key {
			reply()
			return nil
		}
		if e == nil || errors.Is(err, store.ErrLibraryFull) {
			_ = s.storage.Delete(context.WithoutCancel(ctx), key)
		}
		if e == nil && existing.UserID == u.ID && existing.FileSize == n {
			reply()
			return nil
		}
		if errors.Is(err, store.ErrLibraryFull) {
			return httpErr(413, "Library full")
		}
		return err
	}
	reply()
	return nil
}
