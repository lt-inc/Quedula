package editor

// Studio agent: one LLM step with tool use. The tools run in the user's browser (the Studio
// iframe exposes window.effectcraft), so the backend is stateless: the page sends the whole
// conversation, gets back the assistant's blocks, runs the tool calls itself and sends the
// results with the next request. The conversation is in Anthropic's block format on the wire;
// for OpenRouter it is converted to the OpenAI chat format.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/lt-inc/naebalus/be/internal/llmctl"
)

// AgentMessage is one conversation turn; Content is a string or a list of blocks
// (text, tool_use, tool_result, image), exactly as in the Anthropic Messages API.
type AgentMessage struct {
	Role    string          `json:"role"`
	Content json.RawMessage `json:"content"`
}

type agentBlock struct {
	Type      string          `json:"type"`
	Text      string          `json:"text,omitempty"`
	ID        string          `json:"id,omitempty"`
	Name      string          `json:"name,omitempty"`
	Input     json.RawMessage `json:"input,omitempty"`
	ToolUseID string          `json:"tool_use_id,omitempty"`
	IsError   bool            `json:"is_error,omitempty"`
	Content   json.RawMessage `json:"content,omitempty"` // tool_result: string or blocks
	Source    *struct {
		Type      string `json:"type"`
		MediaType string `json:"media_type"`
		Data      string `json:"data"`
	} `json:"source,omitempty"`
}

// AgentTool is a tool the model may call.
type AgentTool struct {
	Name        string
	Description string
	Schema      map[string]any
}

// AgentReply is the assistant turn: blocks to append to the conversation as-is.
type AgentReply struct {
	Blocks     []agentBlock `json:"content"`
	StopReason string       `json:"stop_reason"` // "tool_use" when the page must run tools and call again
}

func obj(props map[string]any, required ...string) map[string]any {
	s := map[string]any{"type": "object", "properties": props}
	if len(required) > 0 {
		s["required"] = required
	}
	return s
}

// StudioTools are offered to the model. window.effectcraft does the real work (see StudioFrame.tsx).
func StudioTools() []AgentTool {
	str := func(d string) map[string]any { return map[string]any{"type": "string", "description": d} }
	return []AgentTool{
		{"list_commands", "List EffectCraft engine commands (id, description, parameters). There are hundreds: pass `filter` (a word such as 'keyframe', 'blur', 'layer', 'render') to narrow the list. Always look a command up before using it.",
			obj(map[string]any{"filter": str("substring of the command id or description; empty = first page")})},
		{"run_command", "Run one engine command with typed parameters. Returns the command's result or an error message; on error read it, fix the parameters and retry.",
			obj(map[string]any{"command": str("command id from list_commands"), "params": map[string]any{"type": "object", "description": "command parameters"}}, "command")},
		{"inspect", "Describe the current state of the app UI (panels, widgets with their automation ids, current composition). Use it to learn what exists before changing things and to check the result.",
			obj(map[string]any{})},
		{"request", "Low-level control request `method` with `params` (for example reading the project/property tree or keyframes). Method names appear in list_commands/inspect output; do not guess them.",
			obj(map[string]any{"method": str("control method name"), "params": map[string]any{"type": "object"}}, "method")},
		{"screenshot", "Take a screenshot of the whole editor window. Returned as an image.", obj(map[string]any{})},
		{"render_frame", "Render one frame of a composition and return it as an image: use it to verify visual results.",
			obj(map[string]any{"comp": str("composition name (optional, default: the active one)"), "time": map[string]any{"type": "number", "description": "time in seconds (optional)"}})},
		{"list_library_videos", "List the user's library videos (id, title, duration).", obj(map[string]any{})},
		{"add_library_video", "Import a library video into the project (it becomes a project file you can use as a layer source).",
			obj(map[string]any{"video_id": str("id from list_library_videos")}, "video_id")},
	}
}

func StudioSystemPrompt(tool string) string {
	return `You operate ` + toolTitle(tool) + `, a browser-based video editor, on behalf of the user through tools. The user watches the editor while you work and sees your messages in a chat next to it.

How to work:
- Reply in the user's language. Be brief: say what you are about to do in one sentence, then act.
- Never guess command ids or parameters. Use list_commands (with a filter) to find a command and read its parameter list, then run_command. If a command fails, read the error and fix the call; do not repeat the same call.
- Work in small verified steps: inspect or render_frame/screenshot after meaningful changes and compare with what the user asked for. Do not claim success you have not seen.
- If the request is ambiguous in a way that changes the result a lot, ask one short question instead of guessing. For small gaps choose a sensible default and say so.
- Prefer undoable, non-destructive changes; do not delete or overwrite the user's work unless asked.
- You cannot save/export to the library yourself unless a command does it; when the work is done tell the user what to press next (for example "Save a render to the library").
- Stop when the request is fulfilled: finish with a 1-3 sentence summary of what you changed.`
}

func toolTitle(tool string) string {
	if tool == "filmcraft" {
		return "FilmCraft (a non-linear video editor: timeline, cuts, transitions, titles, audio)"
	}
	return "EffectCraft (a motion-graphics / compositing editor: compositions, layers, keyframes, effects)"
}

// AgentStep performs one model call. ctx should carry the deadline.
func (p *Planner) AgentStep(ctx context.Context, system string, msgs []AgentMessage, tools []AgentTool) (*AgentReply, Usage, error) {
	eff := p.Effective(ctx)
	if eff.Provider == llmctl.ProviderAnthropic {
		return p.agentAnthropic(ctx, eff, system, msgs, tools)
	}
	return p.agentOpenRouter(ctx, eff, system, msgs, tools)
}

func (p *Planner) agentAnthropic(ctx context.Context, eff llmctl.Settings, system string, msgs []AgentMessage, tools []AgentTool) (*AgentReply, Usage, error) {
	if !usableKey(p.cfg.AnthropicKey) {
		return nil, Usage{}, errors.New("anthropic: no API key configured")
	}
	model := eff.AnthropicModel
	var ts []map[string]any
	for i, t := range tools {
		m := map[string]any{"name": t.Name, "description": t.Description, "input_schema": t.Schema}
		if i == len(tools)-1 {
			m["cache_control"] = map[string]string{"type": "ephemeral"} // caches tools + system
		}
		ts = append(ts, m)
	}
	payload := map[string]any{
		"model": model, "max_tokens": 4096, "tools": ts, "messages": msgs,
		"system": []map[string]any{{"type": "text", "text": system, "cache_control": map[string]string{"type": "ephemeral"}}},
	}
	if eff.Effort != "" {
		payload["output_config"] = map[string]string{"effort": eff.Effort}
	}
	body, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.anthropicURL+"/v1/messages", bytes.NewReader(body))
	if err != nil {
		return nil, Usage{}, err
	}
	req.Header.Set("x-api-key", strings.TrimSpace(p.cfg.AnthropicKey))
	req.Header.Set("anthropic-version", "2023-06-01")
	req.Header.Set("Content-Type", "application/json")
	resp, err := p.client.Do(req)
	if err != nil {
		return nil, Usage{}, fmt.Errorf("anthropic: %w", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode != http.StatusOK {
		return nil, Usage{}, fmt.Errorf("anthropic: HTTP %d: %s", resp.StatusCode, tail(string(raw)))
	}
	var doc struct {
		Model      string       `json:"model"`
		StopReason string       `json:"stop_reason"`
		Content    []agentBlock `json:"content"`
		Usage      struct {
			InputTokens         int `json:"input_tokens"`
			OutputTokens        int `json:"output_tokens"`
			CacheCreationTokens int `json:"cache_creation_input_tokens"`
			CacheReadTokens     int `json:"cache_read_input_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, Usage{}, errors.New("anthropic: unexpected response")
	}
	in := doc.Usage.InputTokens + doc.Usage.CacheCreationTokens + doc.Usage.CacheReadTokens
	u := Usage{Provider: llmctl.ProviderAnthropic, Model: model, PromptTokens: in, CompletionTokens: doc.Usage.OutputTokens}
	if doc.Model != "" {
		u.Model = doc.Model
	}
	if c, ok := llmctl.AnthropicCost(u.Model, int64(in), int64(doc.Usage.OutputTokens)); ok {
		u.CostUSD = c
	}
	if doc.StopReason == "refusal" {
		return nil, u, errors.New("anthropic declined the request")
	}
	// keep only blocks the page needs (drop thinking etc.)
	var blocks []agentBlock
	for _, b := range doc.Content {
		if b.Type == "text" || b.Type == "tool_use" {
			blocks = append(blocks, b)
		}
	}
	return &AgentReply{Blocks: blocks, StopReason: doc.StopReason}, u, nil
}

// toOpenAI converts the block conversation to the OpenAI chat format.
func toOpenAI(system string, msgs []AgentMessage) ([]map[string]any, error) {
	out := []map[string]any{{"role": "system", "content": system}}
	for _, m := range msgs {
		var text string
		if json.Unmarshal(m.Content, &text) == nil {
			out = append(out, map[string]any{"role": m.Role, "content": text})
			continue
		}
		var blocks []agentBlock
		if err := json.Unmarshal(m.Content, &blocks); err != nil {
			return nil, errors.New("invalid message content")
		}
		switch m.Role {
		case "assistant":
			var sb strings.Builder
			var calls []map[string]any
			for _, b := range blocks {
				switch b.Type {
				case "text":
					sb.WriteString(b.Text)
				case "tool_use":
					args := string(b.Input)
					if args == "" {
						args = "{}"
					}
					calls = append(calls, map[string]any{"id": b.ID, "type": "function",
						"function": map[string]any{"name": b.Name, "arguments": args}})
				}
			}
			msg := map[string]any{"role": "assistant", "content": sb.String()}
			if len(calls) > 0 {
				msg["tool_calls"] = calls
			}
			out = append(out, msg)
		default: // user: text, images and tool results
			var images []map[string]any
			var texts []string
			for _, b := range blocks {
				switch b.Type {
				case "text":
					texts = append(texts, b.Text)
				case "tool_result":
					var s string
					var inner []agentBlock
					if json.Unmarshal(b.Content, &s) != nil && json.Unmarshal(b.Content, &inner) == nil {
						var parts []string
						for _, ib := range inner {
							switch ib.Type {
							case "text":
								parts = append(parts, ib.Text)
							case "image":
								if ib.Source != nil {
									images = append(images, map[string]any{"type": "image_url", "image_url": map[string]string{
										"url": "data:" + ib.Source.MediaType + ";base64," + ib.Source.Data}})
									parts = append(parts, "[image attached below]")
								}
							}
						}
						s = strings.Join(parts, "\n")
					}
					if b.IsError {
						s = "ERROR: " + s
					}
					out = append(out, map[string]any{"role": "tool", "tool_call_id": b.ToolUseID, "content": s})
				}
			}
			// tool messages must directly follow the assistant turn; extra user content goes after them
			if len(texts) > 0 || len(images) > 0 {
				parts := []map[string]any{}
				for _, t := range texts {
					parts = append(parts, map[string]any{"type": "text", "text": t})
				}
				parts = append(parts, images...)
				out = append(out, map[string]any{"role": "user", "content": parts})
			}
		}
	}
	return out, nil
}

func (p *Planner) agentOpenRouter(ctx context.Context, eff llmctl.Settings, system string, msgs []AgentMessage, tools []AgentTool) (*AgentReply, Usage, error) {
	if !usableKey(p.cfg.OpenRouterKey) {
		return nil, Usage{}, errors.New("openrouter: no API key configured")
	}
	conv, err := toOpenAI(system, msgs)
	if err != nil {
		return nil, Usage{}, err
	}
	var ts []map[string]any
	for _, t := range tools {
		ts = append(ts, map[string]any{"type": "function", "function": map[string]any{
			"name": t.Name, "description": t.Description, "parameters": t.Schema}})
	}
	model := eff.OpenRouterModel
	body, _ := json.Marshal(map[string]any{
		"model": model, "temperature": 0.2, "max_tokens": 4096, "messages": conv, "tools": ts,
		"usage": map[string]bool{"include": true},
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.baseURL+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return nil, Usage{}, err
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(p.cfg.OpenRouterKey))
	req.Header.Set("Content-Type", "application/json")
	resp, err := p.client.Do(req)
	if err != nil {
		return nil, Usage{}, fmt.Errorf("openrouter: %w", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode != http.StatusOK {
		return nil, Usage{}, fmt.Errorf("openrouter: HTTP %d: %s", resp.StatusCode, tail(string(raw)))
	}
	var doc struct {
		Usage struct {
			PromptTokens     int     `json:"prompt_tokens"`
			CompletionTokens int     `json:"completion_tokens"`
			Cost             float64 `json:"cost"`
		} `json:"usage"`
		Choices []struct {
			Message struct {
				Content   string `json:"content"`
				ToolCalls []struct {
					ID       string `json:"id"`
					Function struct {
						Name      string `json:"name"`
						Arguments string `json:"arguments"`
					} `json:"function"`
				} `json:"tool_calls"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil || len(doc.Choices) == 0 {
		return nil, Usage{}, errors.New("openrouter: unexpected response")
	}
	u := Usage{Provider: llmctl.ProviderOpenRouter, Model: model, PromptTokens: doc.Usage.PromptTokens,
		CompletionTokens: doc.Usage.CompletionTokens, CostUSD: doc.Usage.Cost}
	m := doc.Choices[0].Message
	reply := &AgentReply{StopReason: "end_turn"}
	if strings.TrimSpace(m.Content) != "" {
		reply.Blocks = append(reply.Blocks, agentBlock{Type: "text", Text: m.Content})
	}
	for _, c := range m.ToolCalls {
		in := json.RawMessage(strings.TrimSpace(c.Function.Arguments))
		if !json.Valid(in) || len(in) == 0 {
			in = json.RawMessage("{}")
		}
		reply.Blocks = append(reply.Blocks, agentBlock{Type: "tool_use", ID: c.ID, Name: c.Function.Name, Input: in})
		reply.StopReason = "tool_use"
	}
	return reply, u, nil
}
