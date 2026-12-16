package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
)

const publishingKeyPrefix = "qdl_"

type publishingContextKey struct{}

type publishingRequest struct {
	access model.ProductAccess
	key    string
	hash   string
}

func publicPublishingRequest(r *http.Request) (publishingRequest, bool) {
	request, ok := r.Context().Value(publishingContextKey{}).(publishingRequest)
	return request, ok
}

func keyHash(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}

func publishingError(err error) error {
	switch {
	case errors.Is(err, store.ErrPublishingInFlight):
		return httpErr(http.StatusConflict, "Wait for the current publication to finish")
	case errors.Is(err, store.ErrTikTokWindow), errors.Is(err, store.ErrYouTubeWindow):
		return httpErr(http.StatusTooManyRequests, err.Error())
	case errors.Is(err, store.ErrPublishingLimit):
		return httpErr(http.StatusTooManyRequests, "Publication limit reached")
	case errors.Is(err, store.ErrAPIPeriod):
		return httpErr(http.StatusPaymentRequired, "Scheduled time is outside the assigned tariff period")
	case errors.Is(err, store.ErrAPIAccount):
		return httpErr(http.StatusForbidden, "Account selection is invalid or exceeds the tariff limit")
	case errors.Is(err, store.ErrRequestKey):
		return httpErr(http.StatusConflict, "Idempotency key was already used with a different request")
	default:
		return err
	}
}

func (s *Server) publishingAuthed(fn userHandler) http.HandlerFunc {
	return s.h(func(w http.ResponseWriter, r *http.Request) error {
		raw, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok || len(raw) != len(publishingKeyPrefix)+64 || !strings.HasPrefix(raw, publishingKeyPrefix) {
			return httpErr(http.StatusUnauthorized, "Invalid API key")
		}
		ctx := r.Context()
		key, err := s.store.PublishingKeyByHash(ctx, keyHash(raw))
		if err != nil {
			return notFoundOr(err, http.StatusUnauthorized, "Invalid API key")
		}
		user, err := s.store.UserByID(ctx, key.UserID)
		if err != nil {
			return notFoundOr(err, http.StatusUnauthorized, "Invalid API key")
		}
		access, err := s.productAccess(ctx, user)
		if err != nil {
			return err
		}
		if !user.IsActive || !access.Allows(key.Version) {
			return httpErr(http.StatusUnauthorized, "Invalid API key")
		}
		if !access.Covers(time.Now()) {
			return httpErr(http.StatusPaymentRequired, "No active Quedula API tariff")
		}
		if access.APIDisabled {
			return httpErr(http.StatusForbidden, "Publishing API access disabled")
		}
		if err := s.store.AdmitPublishingRequest(ctx, key, access.APIDailyLimit); err != nil {
			switch {
			case errors.Is(err, store.ErrAPIRequestLimit):
				return httpErr(http.StatusTooManyRequests, "Daily API request limit reached (UTC)")
			case errors.Is(err, store.ErrNotFound):
				return httpErr(http.StatusUnauthorized, "Invalid API key")
			default:
				return httpErr(http.StatusServiceUnavailable, "API access is temporarily unavailable")
			}
		}
		return fn(w, r.WithContext(context.WithValue(ctx, publishingContextKey{}, publishingRequest{access: access})), user)
	})
}

func (s *Server) publishingSettings(w http.ResponseWriter, r *http.Request, u *model.User) error {
	access, err := s.productAccess(r.Context(), u)
	if err != nil {
		return err
	}
	keys, err := s.store.PublishingKeys(r.Context(), u.ID, access.CredentialVersion)
	if err != nil {
		return err
	}
	accounts, err := s.store.APIAccountIDs(r.Context(), u.ID)
	if err != nil {
		return err
	}
	if accounts == nil {
		accounts = []uuid.UUID{}
	}
	spent, reserved, err := s.store.PublicationCounts(r.Context(), u.ID, access.PeriodID)
	if err != nil {
		return err
	}
	used, err := s.store.LibraryBytes(r.Context(), u.ID)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"library_bytes": used, "free_library_limit": store.FreeLibraryBytes,
		"spent": spent, "reserved": reserved,
		"keys": keys, "account_ids": accounts, "tariff": access,
	})
	return nil
}

func (s *Server) createPublishingKey(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var body struct {
		Name string `json:"name"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	body.Name = strings.TrimSpace(body.Name)
	if body.Name == "" || len(body.Name) > 80 {
		return unprocessable("Key name must be between 1 and 80 bytes")
	}
	access, err := s.productAccess(r.Context(), u)
	if err != nil {
		return err
	}
	version := s.browserProductVersion(r)
	if !access.Allows(version) {
		return httpErr(http.StatusUnauthorized, "Sign in through ltID")
	}
	if !access.Covers(time.Now()) {
		return httpErr(http.StatusPaymentRequired, "No active Quedula API tariff")
	}
	if access.APIDisabled {
		return httpErr(http.StatusForbidden, "Publishing API access disabled")
	}
	var entropy [32]byte
	if _, err := rand.Read(entropy[:]); err != nil {
		return err
	}
	raw := publishingKeyPrefix + hex.EncodeToString(entropy[:])
	key, err := s.store.CreatePublishingKey(r.Context(), u.ID, body.Name, raw[:len(publishingKeyPrefix)+8], keyHash(raw), version)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusCreated, map[string]any{"key": raw, "item": key})
	return nil
}

func (s *Server) revokePublishingKey(w http.ResponseWriter, r *http.Request, u *model.User) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	if err := s.store.RevokePublishingKey(r.Context(), u.ID, id); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Server) selectAPIAccounts(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var body struct {
		AccountIDs []uuid.UUID `json:"account_ids"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	access, err := s.productAccess(r.Context(), u)
	if err != nil {
		return err
	}
	if !access.Allows(s.browserProductVersion(r)) {
		return httpErr(http.StatusUnauthorized, "Sign in through ltID")
	}
	if !access.Covers(time.Now()) {
		return httpErr(http.StatusPaymentRequired, "No active Quedula API tariff")
	}
	if err := s.store.ReplaceAPIAccounts(r.Context(), u.ID, body.AccountIDs, access.AccountLimit); err != nil {
		return publishingError(err)
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Server) publishingAccounts(w http.ResponseWriter, r *http.Request, u *model.User) error {
	request, _ := publicPublishingRequest(r)
	accounts, err := s.store.AccountsByUser(r.Context(), u.ID)
	if err != nil {
		return err
	}
	ids, err := s.store.APIAccountIDs(r.Context(), u.ID)
	if err != nil {
		return err
	}
	active := make(map[uuid.UUID]bool, len(ids))
	if len(ids) <= request.access.AccountLimit {
		for _, id := range ids {
			active[id] = true
		}
	}
	out := make([]accountOut, 0, len(active))
	for _, a := range accounts {
		if active[a.ID] {
			item := toAccountOut(a)
			if a.Platform == model.PlatformYouTube {
				item.PrivacyLevelOptions = []byte(`{"options":["public","unlisted","private"]}`)
			}
			out = append(out, item)
		}
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) createPublishingSchedule(w http.ResponseWriter, r *http.Request, u *model.User) error {
	request, _ := publicPublishingRequest(r)
	request.key = strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if strings.HasPrefix(request.key, "flow:") || request.key == "" || len(request.key) > 128 {
		return unprocessable("Idempotency-Key is required and must be at most 128 bytes")
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxJSONBody))
	if err != nil {
		return unprocessable("Invalid request body")
	}
	request.hash = keyHash(string(body))
	id, err := s.store.PublishingRequest(r.Context(), u.ID, request.key, request.hash)
	if err == nil {
		return s.writeSchedule(w, r, id, http.StatusOK)
	}
	if !errors.Is(err, store.ErrNotFound) {
		return publishingError(err)
	}
	r.Body = io.NopCloser(bytes.NewReader(body))
	return s.createSchedule(w, r.WithContext(context.WithValue(r.Context(), publishingContextKey{}, request)), u)
}

func (s *Server) saveNewSchedule(w http.ResponseWriter, r *http.Request, sc *model.Schedule) error {
	status := http.StatusCreated
	if request, ok := publicPublishingRequest(r); ok {
		if !sc.ScheduledAt.After(time.Now()) {
			return unprocessable("Scheduled time must be in the future")
		}
		sc.ViaAPI, sc.ProductVersion = true, request.access.CredentialVersion
		replay, err := s.store.CreateAPISchedule(r.Context(), sc, request.access, request.key, request.hash)
		if err != nil {
			return publishingError(err)
		}
		if replay {
			status = http.StatusOK
		}
	} else {
		sc.ProductVersion = s.browserProductVersion(r)
		if err := s.store.CreateSchedule(r.Context(), sc); err != nil {
			return err
		}
	}
	return s.writeSchedule(w, r, sc.ID, status)
}

func (s *Server) writeSchedule(w http.ResponseWriter, r *http.Request, id uuid.UUID, status int) error {
	view, err := s.store.ScheduleView(r.Context(), id)
	if err != nil {
		return notFoundOr(err, http.StatusNotFound, "Schedule not found")
	}
	writeJSON(w, status, toScheduleOut(view))
	return nil
}

func (s *Server) browserProductVersion(r *http.Request) uint64 {
	cookie, err := r.Cookie(cookieAccess)
	if err != nil {
		return 0
	}
	_, _, version, _ := s.parseToken(cookie.Value)
	return version
}

func (s *Server) amendSchedule(r *http.Request, sc *model.Schedule, resume bool) error {
	if !sc.ViaAPI && !resume {
		return s.store.UpdatePendingSchedule(r.Context(), sc)
	}
	ctx := r.Context()
	user, err := s.store.UserByID(ctx, sc.UserID)
	if err != nil {
		return err
	}
	version := s.browserProductVersion(r)
	access := model.ProductAccess{}
	if request, ok := publicPublishingRequest(r); ok {
		access, version = request.access, request.access.CredentialVersion
	} else if s.ltid.Enabled() || sc.ViaAPI {
		access, err = s.productAccess(ctx, user)
		if err != nil {
			return err
		}
	}
	if !access.Allows(version) {
		return httpErr(http.StatusUnauthorized, "Sign in through ltID")
	}
	if !resume && sc.ProductVersion != version {
		return httpErr(http.StatusConflict, "Review and resume this schedule in Quedula")
	}
	sc.ProductVersion = version
	if sc.ViaAPI {
		return publishingError(s.store.UpdateAPISchedule(ctx, sc, access, resume))
	}
	return s.store.ResumeSchedule(ctx, sc)
}

func (s *Server) resumeSchedule(w http.ResponseWriter, r *http.Request, u *model.User) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	sc, _, err := s.scheduleWithVideo(r.Context(), id, u)
	if err != nil {
		return err
	}
	var body struct {
		At *flexTime `json:"scheduled_at"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	if body.At == nil {
		return unprocessable("scheduled_at is required")
	}
	if err := ensureRescheduleInFuture(body.At.Time, time.Now()); err != nil {
		return err
	}
	sc.ScheduledAt = body.At.Time
	if err := s.amendSchedule(r, sc, true); err != nil {
		return notFoundOr(err, http.StatusConflict, "Only paused schedules can be resumed")
	}
	return s.writeSchedule(w, r, id, http.StatusOK)
}
