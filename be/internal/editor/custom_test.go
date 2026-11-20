package editor

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/lt-inc/naebalus/be/internal/llmctl"
)

const bloom = `split[a][b];[b]gblur=sigma=20,eq=brightness=0.1[g];[a][g]blend=all_mode=screen:all_opacity=0.45`

func TestValidateGraph(t *testing.T) {
	good := []string{
		bloom,
		"eq=contrast=1.1,colorbalance=rs=0.1:bs=-0.1",
		"lutrgb=r='clip(val*1.1,0,255)':g=val",
		"curves=all='0/0 0.5/0.6 1/1',vignette=angle=0.8",
	}
	for _, g := range good {
		if err := ValidateGraph(g); err != nil {
			t.Errorf("rejected %q: %v", g, err)
		}
	}
	bad := map[string]string{
		"movie file":        "movie=/etc/passwd[x];[x]null",
		"subtitles":         "subtitles=/etc/passwd",
		"drawtext":          "drawtext=textfile=/etc/passwd",
		"lut3d":             "lut3d=file=/etc/passwd",
		"sendcmd":           "sendcmd=f=/etc/passwd",
		"file option":       "eq=file=/x",
		"scale":             "scale=100:100",
		"empty":             " ",
		"empty filter":      "eq=contrast=1.1,,hue=s=0",
		"backslash":         `eq=contrast=1\n`,
		"dollar":            "eq=contrast=$HOME",
		"too long":          "eq=" + strings.Repeat("a", 1600),
		"too many filters":  strings.TrimSuffix(strings.Repeat("eq=contrast=1,", 15), ","),
		"uppercase name":    "EQ=contrast=1",
		"output redirect":   "eq=contrast=1;movie=a",
		"metadata to file":  "metadata=print:file=/tmp/x",
		"quote hides comma": "eq=contrast=1,movie='a,b'",
	}
	for name, g := range bad {
		if err := ValidateGraph(g); err == nil {
			t.Errorf("%s: accepted %q", name, g)
		}
	}
}

func TestSpecCustom(t *testing.T) {
	s, err := parse(t, `{"custom":{"vf":"`+strings.ReplaceAll(bloom, `"`, `\"`)+`","description":"bloom"}}`)
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(s.Stages(), ","); got != "post" {
		t.Fatalf("stages %s", got)
	}
	if _, err := parse(t, `{"custom":{"vf":"movie=/etc/passwd"}}`); err == nil {
		t.Fatal("disallowed filter accepted by Parse")
	}
	if _, err := parse(t, `{"custom":{"vf":"  "}}`); err == nil {
		t.Fatal("empty custom alone should leave an empty spec")
	}
}

func TestTrialRunAndRender(t *testing.T) {
	needFFmpeg(t)
	ctx := context.Background()
	if err := TrialRun(ctx, bloom); err != nil {
		t.Fatalf("bloom graph failed in ffmpeg: %v", err)
	}
	if err := TrialRun(ctx, "eq=contrast=notanumber"); err == nil {
		t.Fatal("bad option value passed the trial")
	}
	if err := TrialRun(ctx, "nosuchfilter=a=1"); err == nil {
		t.Fatal("unknown filter passed the trial")
	}

	dir := t.TempDir()
	src := makeClip(t, dir)
	p, _ := ProbeFile(ctx, src)
	spec, err := parse(t, `{"custom":{"vf":"`+bloom+`"},"fade":{"in":0.2}}`)
	if err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(dir, "post")
	_ = os.MkdirAll(out, 0o755)
	dst := filepath.Join(out, "o.mp4")
	if err := NewLUTStore(filepath.Join(dir, "l")).RenderPost(ctx, spec, src, dst, p, nil); err != nil {
		t.Fatal(err)
	}
	if po, err := ProbeFile(ctx, dst); err != nil || po.Width != p.Width {
		t.Fatalf("custom post output: %+v %v", po, err)
	}
}

// fakeOpenRouter answers with the given contents in turn and reports a cost per call.
func fakeOpenRouter(t *testing.T, contents []string, calls *atomic.Int32) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Usage struct {
				Include bool `json:"include"`
			} `json:"usage"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		if !req.Usage.Include {
			t.Error("request did not ask for usage accounting")
		}
		i := int(calls.Add(1)) - 1
		if i >= len(contents) {
			i = len(contents) - 1
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]string{"content": contents[i]}}},
			"usage":   map[string]any{"prompt_tokens": 100, "completion_tokens": 50, "cost": 0.0021},
		})
	}))
}

func TestPlannerCostAndSelfCorrection(t *testing.T) {
	needFFmpeg(t)
	var calls atomic.Int32
	bad := `{"spec":{"custom":{"vf":"movie=/etc/passwd"}},"explanation":"x"}`
	good := `{"spec":{"custom":{"vf":"` + bloom + `","description":"bloom"}},"explanation":"added a glow"}`
	srv := fakeOpenRouter(t, []string{bad, good}, &calls)
	defer srv.Close()
	p := newTestPlanner("sk-or-test", "m")
	p.baseURL = srv.URL
	spec, expl, usage, err := p.Plan(context.Background(), "make it glow", nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if spec.Custom == nil || expl != "added a glow" || calls.Load() != 2 {
		t.Fatalf("spec=%+v expl=%q calls=%d", spec, expl, calls.Load())
	}
	if usage.CostUSD < 0.0041 || usage.CostUSD > 0.0043 || usage.PromptTokens != 200 || usage.Model != "m" {
		t.Fatalf("cost of both calls must be summed: %+v", usage)
	}

	// a second invalid answer gives up, but the spend is still reported
	calls.Store(0)
	srv2 := fakeOpenRouter(t, []string{bad}, &calls)
	defer srv2.Close()
	p.baseURL = srv2.URL
	_, _, usage, err = p.Plan(context.Background(), "x", nil, nil)
	if err == nil || usage.CostUSD < 0.0041 {
		t.Fatalf("expected an error with the spend recorded, got %v %+v", err, usage)
	}
}

func newTestPlanner(key, model string) *Planner {
	return NewPlanner(PlannerConfig{
		OpenRouterKey: key,
		Defaults:      llmctl.Settings{Provider: llmctl.ProviderOpenRouter, OpenRouterModel: model},
	})
}

func TestEffectRecipesAreValidAndRender(t *testing.T) {
	needFFmpeg(t)
	for _, r := range effectRecipes {
		if err := ValidateGraph(r.VF); err != nil {
			t.Errorf("%s: %v", r.Name, err)
			continue
		}
		if err := TrialRun(context.Background(), r.VF); err != nil {
			t.Errorf("%s: %v", r.Name, err)
		}
	}
	if !strings.Contains(systemPrompt(), "hue=s=0") {
		t.Error("recipes are not part of the planner prompt")
	}
}
