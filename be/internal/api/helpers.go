package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
)

// apiError is an error with an HTTP status; it is rendered as {"detail": "..."}.
type apiError struct {
	status int
	detail string
}

func (e *apiError) Error() string { return e.detail }

func httpErr(status int, detail string) *apiError { return &apiError{status: status, detail: detail} }

func unprocessable(detail string) *apiError { return httpErr(http.StatusUnprocessableEntity, detail) }

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if v == nil {
		return
	}
	if err := json.NewEncoder(w).Encode(v); err != nil {
		slog.Warn("failed to write response", "err", err)
	}
}

type handlerFunc func(w http.ResponseWriter, r *http.Request) error

// h adapts a handler that returns an error: *apiError becomes a JSON error response,
// anything else a logged 500.
func (s *Server) h(fn handlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if err := fn(w, r); err != nil {
			var ae *apiError
			if errors.As(err, &ae) {
				writeJSON(w, ae.status, map[string]string{"detail": ae.detail})
				return
			}
			slog.Error("request failed", "method", r.Method, "route", routeOf(r), "err", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Internal Server Error"})
		}
	}
}

type userHandler func(w http.ResponseWriter, r *http.Request, u *model.User) error

// authed requires a valid access-token cookie.
func (s *Server) authed(fn userHandler) http.HandlerFunc {
	return s.h(func(w http.ResponseWriter, r *http.Request) error {
		u, err := s.currentUser(r)
		if err != nil {
			return err
		}
		return fn(w, r, u)
	})
}

const maxJSONBody = 1 << 20

// decodeJSON reads a JSON body. Malformed bodies are a 422, as in FastAPI.
func decodeJSON(w http.ResponseWriter, r *http.Request, v any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBody)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		return unprocessable("Invalid request body")
	}
	return nil
}

func pathUUID(r *http.Request, name string) (uuid.UUID, error) {
	id, err := uuid.Parse(r.PathValue(name))
	if err != nil {
		return uuid.Nil, unprocessable("Invalid " + name)
	}
	return id, nil
}

func notFoundOr(err error, status int, detail string) error {
	if errors.Is(err, store.ErrNotFound) {
		return httpErr(status, detail)
	}
	return err
}

// flexTime accepts RFC 3339 timestamps as well as naive ones (treated as UTC), like
// pydantic does for `datetime`.
type flexTime struct{ time.Time }

var flexLayouts = []string{
	time.RFC3339Nano,
	"2006-01-02T15:04:05.999999999",
	"2006-01-02 15:04:05.999999999Z07:00",
	"2006-01-02 15:04:05.999999999",
	"2006-01-02",
}

func parseFlexTime(s string) (time.Time, error) {
	s = strings.TrimSpace(s)
	for _, layout := range flexLayouts {
		if t, err := time.ParseInLocation(layout, s, time.UTC); err == nil {
			return t, nil
		}
	}
	return time.Time{}, fmt.Errorf("invalid datetime %q", s)
}

func (t *flexTime) UnmarshalJSON(b []byte) error {
	var s string
	if err := json.Unmarshal(b, &s); err != nil {
		return err
	}
	parsed, err := parseFlexTime(s)
	if err != nil {
		return err
	}
	t.Time = parsed
	return nil
}
