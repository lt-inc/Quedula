package editor

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/lt-inc/naebalus/be/internal/llmctl"
)

func TestPlannerSettingsPrecedenceAndKeys(t *testing.T) {
	var saved *llmctl.Settings
	p := NewPlanner(PlannerConfig{
		OpenRouterKey: "sk-or-x",
		AnthropicKey:  "<no value>", // an Infisical placeholder is not a key
		Defaults:      llmctl.Settings{Provider: "openrouter", OpenRouterModel: "vendor/default", AnthropicModel: "claude-sonnet-5-5"},
		Load:          func(context.Context) (*llmctl.Settings, error) { return saved, nil },
	})
	ctx := context.Background()
	if eff := p.Effective(ctx); eff.Provider != "openrouter" || eff.Model() != "vendor/default" {
		t.Fatalf("defaults: %+v", eff)
	}
	if k := p.Keys(); !k["openrouter"] || k["anthropic"] {
		t.Fatalf("keys: %v", k)
	}
	// The panel chooses Anthropic with a model; empty fields still fall back to the defaults.
	saved = &llmctl.Settings{Provider: "anthropic", AnthropicModel: "claude-opus-5-5"}
	if eff := p.Effective(ctx); eff.Provider != "anthropic" || eff.Model() != "claude-opus-5-5" || eff.OpenRouterModel != "vendor/default" {
		t.Fatalf("saved: %+v", eff)
	}
	// ...but there is no Anthropic key, so the planner reports itself as not usable.
	if p.Enabled(ctx) {
		t.Fatal("must not be enabled when the chosen provider has no key")
	}
}

func TestChatAnthropic(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path != "/v1/messages" || r.Header.Get("x-api-key") != "sk-ant-test" || r.Header.Get("anthropic-version") == "" {
			t.Errorf("bad request: %s %v", r.URL.Path, r.Header)
		}
		var req struct {
			Model    string `json:"model"`
			System   string `json:"system"`
			Messages []struct {
				Role string `json:"role"`
			} `json:"messages"`
			Output map[string]string `json:"output_config"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		if req.Model != "claude-sonnet-5-5" || !strings.Contains(req.System, "planner") || req.Output["effort"] != "low" {
			t.Errorf("payload: %+v", req)
		}
		for _, m := range req.Messages {
			if m.Role == "system" {
				t.Error("system prompt must be top-level, not a message")
			}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"model": "claude-sonnet-5-5", "stop_reason": "end_turn",
			"content": []map[string]string{{"type": "text", "text": "Here:\n{\"spec\":{\"speed\":1.5},\"explanation\":\"faster\"}"}},
			"usage":   map[string]int{"input_tokens": 1000, "output_tokens": 200},
		})
	}))
	defer srv.Close()
	p := NewPlanner(PlannerConfig{
		AnthropicKey: "sk-ant-test",
		Defaults:     llmctl.Settings{Provider: "anthropic", AnthropicModel: "claude-sonnet-5-5", Effort: "low"},
	})
	p.anthropicURL = srv.URL
	spec, expl, usage, err := p.Plan(context.Background(), "speed it up", nil)
	if err != nil {
		t.Fatal(err)
	}
	if spec.Speed == nil || *spec.Speed != 1.5 || expl != "faster" || calls.Load() != 1 {
		t.Fatalf("spec=%+v expl=%q calls=%d", spec, expl, calls.Load())
	}
	// 1000 in @ $2/M + 200 out @ $10/M = 0.004
	if usage.Provider != "anthropic" || usage.CostUSD < 0.0039 || usage.CostUSD > 0.0041 || usage.PromptTokens != 1000 {
		t.Fatalf("usage: %+v", usage)
	}
}

func TestChatAnthropicErrors(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":{"message":"invalid x-api-key"}}`))
	}))
	defer srv.Close()
	p := NewPlanner(PlannerConfig{AnthropicKey: "bad", Defaults: llmctl.Settings{Provider: "anthropic", AnthropicModel: "m"}})
	p.anthropicURL = srv.URL
	if _, _, _, err := p.Plan(context.Background(), "x", nil); err == nil || !strings.Contains(err.Error(), "HTTP 401") {
		t.Fatalf("want an HTTP 401 error, got %v", err)
	}
	// no key at all: a clear error, no network call
	p2 := NewPlanner(PlannerConfig{Defaults: llmctl.Settings{Provider: "anthropic", AnthropicModel: "m"}})
	if _, _, _, err := p2.Plan(context.Background(), "x", nil); err == nil || !strings.Contains(err.Error(), "no API key") {
		t.Fatalf("want a no-key error, got %v", err)
	}
}

func TestSettingsNormalize(t *testing.T) {
	bad := []llmctl.Settings{
		{Provider: "gpt"},
		{Provider: "anthropic", AnthropicModel: "vendor/model"},
		{Provider: "openrouter", OpenRouterModel: "has space"},
		{Provider: "openrouter", Effort: "ultra"},
	}
	for _, s := range bad {
		if _, err := s.Normalize(); err == nil {
			t.Errorf("accepted %+v", s)
		}
	}
	if v, err := (llmctl.Settings{Provider: " OpenRouter ", Effort: "HIGH"}).Normalize(); err != nil || v.Provider != "openrouter" || v.Effort != "high" {
		t.Fatalf("normalize: %+v %v", v, err)
	}
}
