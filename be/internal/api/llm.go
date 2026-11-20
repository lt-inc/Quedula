package api

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/lt-inc/naebalus/be/internal/llmctl"
)

// The LLM control API of the terex panel's AI tab (scope "quedula"). It is served only by the
// cluster-internal listener (InternalHandler); terex main-be proxies the panel to it.

func (s *Server) llmOverview(r *http.Request) (*llmctl.Overview, error) {
	ctx := r.Context()
	saved, err := s.store.LLMSettings(ctx, llmctl.ScopeQuedula)
	if err != nil {
		return nil, err
	}
	st := &llmctl.Status{Providers: s.planner.Keys(), Defaults: s.planner.Defaults()}
	if st.Providers[llmctl.ProviderOpenRouter] {
		kctx, cancel := context.WithTimeout(ctx, 8*time.Second)
		defer cancel()
		if st.OpenRouterKey, err = llmctl.OpenRouterKeyInfo(kctx, nil, s.cfg.OpenRouterAPIKey); err != nil {
			st.KeyError = err.Error()
		}
	}
	return &llmctl.Overview{Scope: llmctl.ScopeQuedula, Settings: saved, Effective: s.planner.Effective(ctx), Status: st}, nil
}

func (s *Server) getLLM(w http.ResponseWriter, r *http.Request) error {
	out, err := s.llmOverview(r)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) putLLM(w http.ResponseWriter, r *http.Request) error {
	var in llmctl.Settings
	if err := decodeJSON(w, r, &in); err != nil {
		return err
	}
	v, err := in.Normalize()
	if err != nil {
		if errors.Is(err, llmctl.ErrInvalid) {
			return unprocessable(err.Error())
		}
		return err
	}
	if !s.planner.Keys()[v.Provider] {
		return unprocessable("Quedula has no API key for " + v.Provider)
	}
	if err := s.store.SaveLLMSettings(r.Context(), llmctl.ScopeQuedula, v); err != nil {
		return err
	}
	return s.getLLM(w, r)
}

func (s *Server) getLLMUsage(w http.ResponseWriter, r *http.Request) error {
	days, err := strconv.Atoi(r.URL.Query().Get("days"))
	if err != nil {
		days = 7
	}
	days = min(max(days, 1), 365)
	now := time.Now().UTC()
	since := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC).AddDate(0, 0, 1-days)
	rows, err := s.store.PlanUsageRows(r.Context(), since)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, llmctl.UsageReport{Since: since, Rows: rows})
	return nil
}
