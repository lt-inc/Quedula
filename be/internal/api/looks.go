package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/editor"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
)

type lookOut struct {
	ID          uuid.UUID      `json:"id"`
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Color       *editor.Color  `json:"color,omitempty"`
	Custom      *editor.Custom `json:"custom,omitempty"`
	CreatedAt   time.Time      `json:"created_at"`
}

func toLookOut(l *model.EditLook) lookOut {
	out := lookOut{ID: l.ID, Name: l.Name, Description: l.Description, CreatedAt: l.CreatedAt}
	var body struct {
		Color  *editor.Color  `json:"color"`
		Custom *editor.Custom `json:"custom"`
	}
	if json.Unmarshal(l.Look, &body) == nil {
		out.Color, out.Custom = body.Color, body.Custom
	}
	return out
}

func (s *Server) listLooks(w http.ResponseWriter, r *http.Request, u *model.User) error {
	looks, err := s.store.LooksByUser(r.Context(), u.ID, 100)
	if err != nil {
		return err
	}
	out := make([]lookOut, 0, len(looks))
	for _, l := range looks {
		out = append(out, toLookOut(l))
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// createLook saves the colour grade and/or custom effect currently in the editor.
func (s *Server) createLook(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var in struct {
		Name        string         `json:"name"`
		Description string         `json:"description"`
		Color       *editor.Color  `json:"color"`
		Custom      *editor.Custom `json:"custom"`
	}
	if err := decodeJSON(w, r, &in); err != nil {
		return err
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return unprocessable("name is required")
	}
	if utf8.RuneCountInString(name) > 60 {
		return tooLong("name", 60)
	}
	desc := strings.TrimSpace(in.Description)
	if utf8.RuneCountInString(desc) > 300 {
		desc = string([]rune(desc)[:300])
	}
	// The look is validated like any other spec: ranges clamped, custom graph allowlisted.
	spec := &editor.Spec{Color: in.Color, Custom: in.Custom}
	if err := spec.Normalize(editor.IsLUT); err != nil {
		return asHTTP(err)
	}
	if spec.Custom != nil {
		tctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
		err := editor.TrialRun(tctx, spec.Custom.VF)
		cancel()
		if err != nil {
			return asHTTP(err)
		}
	}
	if n, err := s.store.CountLooks(r.Context(), u.ID); err != nil {
		return err
	} else if n >= store.MaxLooksPerUser() {
		return httpErr(http.StatusTooManyRequests, "Too many saved looks, delete one first")
	}
	body, err := json.Marshal(map[string]any{"color": spec.Color, "custom": spec.Custom})
	if err != nil {
		return err
	}
	l := &model.EditLook{UserID: u.ID, Name: name, Description: desc, Look: body}
	if err := s.store.InsertLook(r.Context(), l); err != nil {
		if errors.Is(err, store.ErrConflict) {
			return httpErr(http.StatusConflict, "A look with this name already exists")
		}
		return err
	}
	writeJSON(w, http.StatusCreated, toLookOut(l))
	return nil
}

func (s *Server) deleteLook(w http.ResponseWriter, r *http.Request, u *model.User) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	if err := s.store.DeleteLook(r.Context(), u.ID, id); err != nil {
		return notFoundOr(err, http.StatusNotFound, "Look not found")
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
