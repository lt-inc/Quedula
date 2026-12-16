package api

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/store"
)

// Only the dedicated internal listener accepts this request. Bind the read
// signature to the exact user path, method and a narrow time window, rather
// than sending the OAuth secret to another endpoint or granting worker access.
func validUsageSignature(r *http.Request, secret string, now time.Time) bool {
	if secret == "" || r.Method != http.MethodGet || r.URL.RawQuery != "" {
		return false
	}
	stamp := r.Header.Get("X-LtID-Timestamp")
	seconds, err := strconv.ParseInt(stamp, 10, 64)
	if err != nil || seconds < now.Unix()-60 || seconds > now.Unix()+60 {
		return false
	}
	signature, err := hex.DecodeString(r.Header.Get("X-LtID-Signature"))
	if err != nil || len(signature) != sha256.Size {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte("GET\n" + r.URL.EscapedPath() + "\n" + stamp))
	return hmac.Equal(signature, mac.Sum(nil))
}

func (s *Server) ltidUsage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !validUsageSignature(r, s.cfg.LtidClientSecret, time.Now()) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	subject, err := uuid.Parse(r.PathValue("id"))
	if err != nil || subject == uuid.Nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_subject"})
		return
	}
	ctx := r.Context()
	unavailable := func() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "usage_unavailable"})
	}
	user, err := s.store.UsageOwner(ctx, subject)
	if errors.Is(err, store.ErrNotFound) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not_linked"})
		return
	}
	if err != nil {
		unavailable()
		return
	}
	access, err := s.ltid.Access(ctx, subject, false)
	if err != nil {
		unavailable()
		return
	}
	usage, err := s.store.PublishingActivity(ctx, user, access)
	if err != nil {
		unavailable()
		return
	}
	writeJSON(w, http.StatusOK, usage)
}
