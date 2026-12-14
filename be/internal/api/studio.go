package api

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/lt-inc/naebalus/be/internal/editor"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
)

const (
	maxAgentBody     = 8 << 20 // screenshots travel as base64 inside the conversation
	maxAgentMessages = 120
)

// studioAgentStep runs one LLM step of the Studio chat agent. The page keeps the conversation and
// executes the tool calls in the editor iframe; see editor/agent.go.
func (s *Server) studioAgentStep(w http.ResponseWriter, r *http.Request, u *model.User) error {
	if err := s.requirePaidAI(r.Context(), u); err != nil {
		return err
	}
	if !s.planner.Enabled(r.Context()) {
		return httpErr(http.StatusServiceUnavailable, "The AI assistant is not configured")
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxAgentBody)
	var body struct {
		Tool     string                `json:"tool"`
		Messages []editor.AgentMessage `json:"messages"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		return unprocessable("Invalid request body")
	}
	if body.Tool != "filmcraft" && body.Tool != "effectcraft" {
		return unprocessable("tool must be filmcraft or effectcraft")
	}
	if n := len(body.Messages); n == 0 || n > maxAgentMessages {
		return unprocessable("messages: 1.." + "120 turns")
	}
	if last := body.Messages[len(body.Messages)-1]; last.Role != "user" {
		return unprocessable("the last message must be from the user")
	}
	for _, m := range body.Messages {
		if m.Role != "user" && m.Role != "assistant" {
			return unprocessable("invalid message role")
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 100*time.Second)
	defer cancel()
	reply, usage, err := s.planner.AgentStep(ctx, editor.StudioSystemPrompt(body.Tool), body.Messages, editor.StudioTools())
	if usage.CostUSD > 0 || usage.PromptTokens > 0 {
		rec := store.PlanUsage{Provider: usage.Provider, Model: usage.Model, PromptTokens: usage.PromptTokens,
			CompletionTokens: usage.CompletionTokens, CostUSD: usage.CostUSD, OK: err == nil}
		if rerr := s.store.InsertPlanUsage(context.WithoutCancel(r.Context()), u.ID, nil, rec); rerr != nil {
			slog.Warn("could not record studio agent usage", "err", rerr)
		}
	}
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return httpErr(http.StatusFailedDependency, "The AI assistant took too long, try again")
		}
		slog.Warn("studio agent step failed", "err", err)
		return httpErr(http.StatusFailedDependency, "The AI assistant is unavailable, try again")
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"content": reply.Blocks, "stop_reason": reply.StopReason, "cost_usd": usage.CostUSD,
	})
	return nil
}
