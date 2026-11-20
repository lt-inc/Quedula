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
- ai (heavy GPU effects, use only if explicitly asked): remove_bg {background:{kind:"color",color:"#rrggbb"} | {kind:"blur",radius 5..60}}, glow {color:"#rrggbb" (default golden #ffb43c), intensity 0.05..1, size 2..60} = coloured glow/halo around the person's outline (rim glow, aura, neon outline), relight {direction: left|right|top|bottom|front, intensity 0..1, warmth -1..1}, captions {language:"auto"|"ru"|"en"|..., style: classic|bold|karaoke}

Notes: remove_bg cannot be combined with reframe "blur". Look ideas you can reproduce with color fields (these are NOT lut ids; "lut" must be EXACTLY one of the ids listed above, e.g. a retro/vintage look = lut "warm_film"): ` + strings.Join(presets, "; ") + `.
Be moderate with color values: subtle, professional grades beat extreme ones. If the request is unrelated to editing, return the current spec unchanged and say so in the explanation.`
}

type chatMsg struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// chat sends one chat-completions request and returns the assistant text.
func (p *Planner) chat(ctx context.Context, msgs []chatMsg) (string, error) {
	body, _ := json.Marshal(map[string]any{
		"model":           p.model,
		"temperature":     0.3,
		"response_format": map[string]string{"type": "json_object"},
		"messages":        msgs,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.baseURL+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(p.apiKey))
	req.Header.Set("Content-Type", "application/json")
	resp, err := p.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("openrouter: %w", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("openrouter: HTTP %d: %s", resp.StatusCode, tail(string(raw)))
	}
	var doc struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil || len(doc.Choices) == 0 {
		return "", errors.New("openrouter: unexpected response")
	}
	return doc.Choices[0].Message.Content, nil
}

// Plan asks the model for a new spec. The result is normalized. If the model produced an
// invalid edit, it is shown the error once and asked to fix it, so one wrong field does not
// fail the whole request.
func (p *Planner) Plan(ctx context.Context, prompt string, current *Spec) (*Spec, string, error) {
	cur := []byte("{}")
	if current != nil {
		if b, err := json.Marshal(current); err == nil {
			cur = b
		}
	}
	msgs := []chatMsg{
		{"system", systemPrompt()},
		{"user", "CURRENT SPEC:\n" + string(cur) + "\n\nREQUEST:\n" + prompt},
	}
	for attempt := 0; ; attempt++ {
		content, err := p.chat(ctx, msgs)
		if err != nil {
			return nil, "", err
		}
		spec, explanation, perr := ParsePlan(content)
		var ve ValidationError
		if perr == nil || !errors.As(perr, &ve) || attempt >= 1 {
			return spec, explanation, perr
		}
		msgs = append(msgs, chatMsg{"assistant", content},
			chatMsg{"user", "Your spec was rejected: " + ve.Error() + ". Return the corrected JSON object only."})
	}
}

// lutAliases maps words a model may use for a look to the built-in LUT ids.
var lutAliases = []struct {
	words []string
	id    string
}{
	{[]string{"vintage", "retro", "film", "nostalg"}, "warm_film"},
	{[]string{"teal", "orange", "blockbuster", "hollywood"}, "teal_orange"},
	{[]string{"golden", "gold", "sunset", "sunrise", "warm", "amber"}, "golden_hour"},
	{[]string{"moody", "blue", "cold", "cool", "night"}, "moody_blue"},
	{[]string{"bw", "b&w", "black", "mono", "grey", "gray"}, "bw_contrast"},
	{[]string{"matte", "fade", "pastel", "soft"}, "faded_matte"},
	{[]string{"vivid", "pop", "saturat", "bright", "colorful", "colourful"}, "vivid_pop"},
	{[]string{"cyber", "neon", "synth"}, "cyberpunk"},
	{[]string{"cinema", "movie"}, "cinematic"},
}

// resolveLUT returns a valid LUT id for what the model wrote, or "" if nothing fits.
func resolveLUT(name string) string {
	n := strings.ToLower(strings.TrimSpace(name))
	if IsLUT(n) {
		return n
	}
	for _, a := range lutAliases {
		for _, w := range a.words {
			if strings.Contains(n, w) {
				return a.id
			}
		}
	}
	return ""
}

// fixLUT replaces an unknown colour.lut in a raw spec with the closest built-in look (or drops it).
func fixLUT(raw json.RawMessage) json.RawMessage {
	var m map[string]json.RawMessage
	if json.Unmarshal(raw, &m) != nil || m["color"] == nil {
		return raw
	}
	var color map[string]json.RawMessage
	if json.Unmarshal(m["color"], &color) != nil || color["lut"] == nil {
		return raw
	}
	var lut string
	if json.Unmarshal(color["lut"], &lut) != nil || lut == "" || IsLUT(lut) {
		return raw
	}
	fixed, _ := json.Marshal(resolveLUT(lut))
	color["lut"] = fixed
	m["color"], _ = json.Marshal(color)
	out, err := json.Marshal(m)
	if err != nil {
		return raw
	}
	return out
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
	spec, err := Parse(fixLUT(out.Spec), IsLUT)
	if errors.Is(err, ErrEmptySpec) {
		return &Spec{}, out.Explanation, nil // nothing to apply (e.g. an unrelated request)
	}
	if err != nil {
		return nil, "", err
	}
	return spec, out.Explanation, nil
}
