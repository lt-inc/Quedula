package editor

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// Planner turns a natural-language request into an EditSpec via OpenRouter.
type Planner struct {
	apiKey  string
	model   string
	baseURL string
	client  *http.Client
}

func NewPlanner(apiKey, model string) *Planner {
	return &Planner{apiKey: apiKey, model: model, baseURL: "https://openrouter.ai/api/v1",
		client: &http.Client{Timeout: 60 * time.Second}}
}

// Enabled reports whether a usable API key is configured. An Infisical template renders a
// secret that does not exist as "<no value>"; that must count as "not configured", not as a key.
func (p *Planner) Enabled() bool {
	if p == nil {
		return false
	}
	k := strings.TrimSpace(p.apiKey)
	return k != "" && !strings.Contains(k, "<no value>")
}

func systemPrompt() string {
	var luts, presets []string
	for _, l := range ListLUTs() {
		luts = append(luts, l.ID)
	}
	for _, pr := range Presets() {
		presets = append(presets, pr.ID+" ("+pr.Description+")")
	}
	return `You are the planner of a short-video editor (TikTok/Shorts, vertical 9:16). Convert the user's request into an EditSpec JSON object.
Reply with ONLY a JSON object: {"spec": <EditSpec>, "explanation": "<1-2 sentences in the user's language: what you changed>"}.

You receive the CURRENT spec; return the COMPLETE new spec (keep the user's earlier choices unless the request changes them). Omit anything that should not be applied. Never invent fields.

EditSpec fields (all optional, ranges are hard limits):
- trim {start,end} seconds
- cut_silence {threshold_db -60..-15, min_silence 0.15..2}   (removes pauses, jump-cut style)
- speed 0.5..2
- reframe {mode: "blur"|"crop"|"fit"}  (to 1080x1920)
- denoise 0..1
- color {brightness -0.5..0.5 (0), contrast 0.5..2 (1), saturation 0..2 (1), gamma 0.5..2 (1), temperature -1..1 (+ warmer), tint -1..1, shadows -1..1, highlights -1..1, vibrance 0..1, vignette 0..1, sharpen 0..1, grain 0..1, lut: one of [` + strings.Join(luts, ", ") + `] or "", lut_strength 0..1}
- fade {in 0..3, out 0..3} seconds
- audio {normalize bool, denoise bool}
- ai (heavy GPU effects, use only if explicitly asked): remove_bg {background:{kind:"color",color:"#rrggbb"} | {kind:"blur",radius 5..60}}, relight {direction: left|right|top|bottom|front, intensity 0..1, warmth -1..1}, captions {language:"auto"|"ru"|"en"|..., style: classic|bold|karaoke}

Notes: remove_bg cannot be combined with reframe "blur". Color presets people know: ` + strings.Join(presets, "; ") + `.
Be moderate with color values: subtle, professional grades beat extreme ones. If the request is unrelated to editing, return the current spec unchanged and say so in the explanation.`
}

// Plan asks the model for a new spec. The result is normalized; invalid output is an error.
func (p *Planner) Plan(ctx context.Context, prompt string, current *Spec) (*Spec, string, error) {
	cur := []byte("{}")
	if current != nil {
		if b, err := json.Marshal(current); err == nil {
			cur = b
		}
	}
	body, _ := json.Marshal(map[string]any{
		"model":           p.model,
		"temperature":     0.3,
		"response_format": map[string]string{"type": "json_object"},
		"messages": []map[string]string{
			{"role": "system", "content": systemPrompt()},
			{"role": "user", "content": "CURRENT SPEC:\n" + string(cur) + "\n\nREQUEST:\n" + prompt},
		},
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.baseURL+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(p.apiKey))
	req.Header.Set("Content-Type", "application/json")
	resp, err := p.client.Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("openrouter: %w", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("openrouter: HTTP %d: %s", resp.StatusCode, tail(string(raw)))
	}
	var doc struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil || len(doc.Choices) == 0 {
		return nil, "", errors.New("openrouter: unexpected response")
	}
	return ParsePlan(doc.Choices[0].Message.Content)
}

// ParsePlan extracts {"spec","explanation"} from a model reply (tolerates code fences) and
// normalizes the spec.
func ParsePlan(content string) (*Spec, string, error) {
	content = strings.TrimSpace(content)
	if i, j := strings.Index(content, "{"), strings.LastIndex(content, "}"); i >= 0 && j > i {
		content = content[i : j+1]
	}
	var out struct {
		Spec        json.RawMessage `json:"spec"`
		Explanation string          `json:"explanation"`
	}
	if err := json.Unmarshal([]byte(content), &out); err != nil || len(out.Spec) == 0 {
		return nil, "", errors.New("planner returned invalid JSON")
	}
	spec, err := Parse(out.Spec, IsLUT)
	if errors.Is(err, ErrEmptySpec) {
		return &Spec{}, out.Explanation, nil // nothing to apply (e.g. an unrelated request)
	}
	if err != nil {
		return nil, "", err
	}
	return spec, out.Explanation, nil
}
