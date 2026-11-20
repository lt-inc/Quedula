package editor

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func parse(t *testing.T, js string) (*Spec, error) {
	t.Helper()
	return Parse([]byte(js), IsLUT)
}

func TestNormalizeClampsAndDefaults(t *testing.T) {
	s, err := parse(t, `{"speed":9,"denoise":-1,"color":{"contrast":5,"lut":"teal_orange"},"fade":{"in":9}}`)
	if err != nil {
		t.Fatal(err)
	}
	if *s.Speed != 2 {
		t.Errorf("speed = %v", *s.Speed)
	}
	if s.Denoise != nil {
		t.Errorf("denoise 0 should be dropped")
	}
	c := s.Color
	if c.Contrast != 2 || c.Saturation != 1 || c.Gamma != 1 || c.LUTStrength != 1 {
		t.Errorf("color defaults/clamp wrong: %+v", c)
	}
	if s.Fade.In != 3 {
		t.Errorf("fade.in = %v", s.Fade.In)
	}
}

func TestNormalizeRejects(t *testing.T) {
	for name, js := range map[string]string{
		"empty":          `{}`,
		"neutral color":  `{"color":{}}`,
		"bad trim":       `{"trim":{"start":5,"end":2}}`,
		"bad reframe":    `{"reframe":{"mode":"stretch"}}`,
		"unknown lut":    `{"color":{"lut":"nope"}}`,
		"bad bg color":   `{"ai":{"remove_bg":{"background":{"kind":"color","color":"green"}}}}`,
		"bad direction":  `{"ai":{"relight":{"direction":"sideways"}}}`,
		"bad style":      `{"ai":{"captions":{"style":"comic"}}}`,
		"bg+blur":        `{"reframe":{"mode":"blur"},"ai":{"remove_bg":{"background":{"kind":"blur"}}}}`,
		"invalid json":   `{`,
		"audio all off":  `{"audio":{}}`,
		"only identical": `{"speed":1}`,
	} {
		if _, err := parse(t, js); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}

func TestStagesAndProgress(t *testing.T) {
	cases := []struct {
		js   string
		want string
	}{
		{`{"trim":{"start":0,"end":3}}`, "pre"},
		{`{"color":{"contrast":1.2}}`, "post"},
		{`{"speed":1.5,"color":{"contrast":1.2}}`, "pre,post"},
		{`{"ai":{"captions":{}}}`, "gpu,post"},
		{`{"speed":1.5,"ai":{"captions":{}}}`, "pre,gpu,post"},
	}
	for _, tc := range cases {
		s, err := parse(t, tc.js)
		if err != nil {
			t.Fatalf("%s: %v", tc.js, err)
		}
		if got := strings.Join(s.Stages(), ","); got != tc.want {
			t.Errorf("%s: stages = %s, want %s", tc.js, got, tc.want)
		}
	}
	s, _ := parse(t, `{"speed":1.5,"ai":{"captions":{}}}`)
	prev := -1
	for _, st := range []string{StagePre, StageGPU, StagePost} {
		for _, p := range []float64{0, 50, 100} {
			v := s.OverallProgress(st, p)
			if v < prev || v > 99 {
				t.Fatalf("progress %s/%v = %d (prev %d)", st, p, v, prev)
			}
			prev = v
		}
	}
	if s.NextStage(StagePre) != StageGPU || s.NextStage(StagePost) != "" {
		t.Error("NextStage wrong")
	}
}

func TestParsePlanTolerantAndSafe(t *testing.T) {
	spec, expl, err := ParsePlan("Sure!\n```json\n{\"spec\":{\"color\":{\"contrast\":9,\"lut\":\"cinematic\"}},\"explanation\":\"ok\"}\n```")
	if err != nil || expl != "ok" || spec.Color.Contrast != 2 {
		t.Fatalf("got %+v %q %v", spec, expl, err)
	}
	spec, _, err = ParsePlan(`{"spec":{},"explanation":"no"}`)
	if err != nil || spec.hasOps() {
		t.Fatalf("empty plan should yield an empty spec, got %+v %v", spec, err)
	}
	// A made-up LUT never reaches a file path: it is mapped to a built-in look or dropped.
	spec, _, err = ParsePlan(`{"spec":{"color":{"contrast":1.2,"lut":"../../etc/passwd"}},"explanation":"x"}`)
	if err != nil || spec.Color.LUT != "" {
		t.Fatalf("path-like LUT must be dropped, got %+v %v", spec, err)
	}
}

func TestColorFiltersNeutralIsEmpty(t *testing.T) {
	c := NeutralColor()
	if got := ColorFilters(&c, ""); len(got) != 0 {
		t.Fatalf("neutral grade produced filters: %v", got)
	}
	var fromJSON Color
	if err := json.Unmarshal([]byte(`{"vignette":0.5}`), &fromJSON); err != nil || fromJSON.Contrast != 1 {
		t.Fatalf("defaults not applied: %+v %v", fromJSON, err)
	}
}

func TestLUTCube(t *testing.T) {
	st := NewLUTStore(t.TempDir())
	for _, l := range ListLUTs() {
		p, err := st.Path(l.ID, 0.73)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := os.ReadFile(p)
		if n := strings.Count(string(b), "\n"); n != 4+lutSize*lutSize*lutSize {
			t.Fatalf("%s: %d lines", l.ID, n)
		}
	}
	// strength 0 is the identity: first non-header entries are 0 0 0, then 1/32 0 0
	p, _ := st.Path("teal_orange", 0)
	lines := strings.Split(string(mustRead(t, p)), "\n")
	if lines[4] != "0.000000 0.000000 0.000000" || lines[5] != "0.031250 0.000000 0.000000" {
		t.Fatalf("identity LUT wrong: %q %q", lines[4], lines[5])
	}
	if _, err := st.Path("../x", 1); err == nil {
		t.Fatal("path traversal id accepted")
	}
}

func mustRead(t *testing.T, p string) []byte {
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// ---- ffmpeg integration (skipped when ffmpeg is not installed) ----

func needFFmpeg(t *testing.T) {
	t.Helper()
	for _, b := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(b); err != nil {
			t.Skip(b + " not installed")
		}
	}
}

func makeClip(t *testing.T, dir string) string {
	t.Helper()
	out := filepath.Join(dir, "src.mp4")
	// 4s 640x360 video; audio: tone 0-1s, silence 1-2.6s, tone 2.6-4s
	cmd := exec.Command("ffmpeg", "-y", "-v", "error",
		"-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25:duration=4",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=4,volume='if(between(t,1,2.6),0,1)':eval=frame",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out)
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("make clip: %v %s", err, b)
	}
	return out
}

func TestRenderPipeline(t *testing.T) {
	needFFmpeg(t)
	ctx := context.Background()
	dir := t.TempDir()
	src := makeClip(t, dir)
	p, err := ProbeFile(ctx, src)
	if err != nil || !p.HasAudio || p.Width != 640 {
		t.Fatalf("probe: %+v %v", p, err)
	}

	spec, err := parse(t, `{"trim":{"start":0.5,"end":3.9},"speed":2,"reframe":{"mode":"blur"},"denoise":0.3,
		"color":{"contrast":1.2,"temperature":0.3,"shadows":0.3,"vibrance":0.4,"vignette":0.4,"sharpen":0.3,"grain":0.2,
		"lut":"teal_orange","lut_strength":0.8},"fade":{"in":0.2,"out":0.2},"audio":{"normalize":true,"denoise":true}}`)
	if err != nil {
		t.Fatal(err)
	}
	pre := filepath.Join(dir, "pre", "out.mp4")
	os.MkdirAll(filepath.Dir(pre), 0o755)
	var last float64
	d, err := RenderPre(ctx, spec, src, pre, p, func(v float64) { last = v })
	if err != nil {
		t.Fatal(err)
	}
	pp, err := ProbeFile(ctx, pre)
	if err != nil || pp.Width != 1080 || pp.Height != 1920 || !pp.HasAudio {
		t.Fatalf("pre output: %+v %v", pp, err)
	}
	if math.Abs(pp.Duration-d) > 0.3 || math.Abs(d-1.7) > 0.2 {
		t.Errorf("pre duration %v (expected ~%v), reported %v", pp.Duration, 1.7, d)
	}
	if last < 90 {
		t.Errorf("progress never reached the end: %v", last)
	}

	post := filepath.Join(dir, "post", "out.mp4")
	os.MkdirAll(filepath.Dir(post), 0o755)
	luts := NewLUTStore(filepath.Join(dir, "luts"))
	if err := luts.RenderPost(ctx, spec, pre, post, pp, nil); err != nil {
		t.Fatal(err)
	}
	if po, err := ProbeFile(ctx, post); err != nil || po.Width != 1080 || !po.HasAudio {
		t.Fatalf("post output: %+v %v", po, err)
	}

	// remux path (no post ops)
	plain, _ := parse(t, `{"ai":{"captions":{}}}`)
	re := filepath.Join(dir, "remux.mp4")
	if err := luts.RenderPost(ctx, plain, src, re, p, nil); err != nil {
		t.Fatal(err)
	}
}

func TestCutSilence(t *testing.T) {
	needFFmpeg(t)
	ctx := context.Background()
	dir := t.TempDir()
	src := makeClip(t, dir)
	p, _ := ProbeFile(ctx, src)
	spec, err := parse(t, `{"cut_silence":{"threshold_db":-40,"min_silence":0.4}}`)
	if err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(dir, "cut.mp4")
	d, err := RenderPre(ctx, spec, src, out, p, nil)
	if err != nil {
		t.Fatal(err)
	}
	// ~1.6s of silence removed from 4s (minus padding)
	if d > 2.7 || d < 2.0 {
		t.Errorf("duration after cut = %v", d)
	}
	if po, err := ProbeFile(ctx, out); err != nil || math.Abs(po.Duration-d) > 0.4 {
		t.Errorf("actual duration %+v vs %v (%v)", po, d, err)
	}
}

func TestPreviewFrame(t *testing.T) {
	needFFmpeg(t)
	dir := t.TempDir()
	jpg := filepath.Join(dir, "f.jpg")
	if b, err := exec.Command("ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180", "-frames:v", "1", jpg).CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, b)
	}
	frame := mustRead(t, jpg)
	spec, _ := parse(t, `{"color":{"saturation":0,"lut":"cyberpunk","vignette":0.5}}`)
	out, err := NewLUTStore(filepath.Join(dir, "l")).RenderPreview(context.Background(), spec, frame)
	if err != nil {
		t.Fatal(err)
	}
	if len(out) < 500 || out[0] != 0xFF || out[1] != 0xD8 {
		t.Fatalf("not a JPEG (%d bytes)", len(out))
	}
	if string(out) == string(frame) {
		t.Fatal("preview did not change the frame")
	}
}

func TestPlannerRejectsPlaceholderKeys(t *testing.T) {
	for key, want := range map[string]bool{
		"sk-or-v1-abc": true, " sk-or-v1-abc\n": true,
		"": false, "   ": false, "<no value>": false, "Bearer <no value>": false,
	} {
		if got := newTestPlanner(key, "m").Enabled(context.Background()); got != want {
			t.Errorf("Enabled(%q) = %v, want %v", key, got, want)
		}
	}
	var nilPlanner *Planner
	if nilPlanner.Enabled(context.Background()) {
		t.Error("nil planner must be disabled")
	}
}

func TestParsePlanFixesUnknownLUT(t *testing.T) {
	for in, want := range map[string]string{
		"vintage": "warm_film", "Retro Film": "warm_film", "golden hour": "golden_hour",
		"cyberpunk neon": "cyberpunk", "warm_film": "warm_film", "zzz-nothing": "",
	} {
		js := `{"spec":{"color":{"contrast":1.2,"lut":"` + in + `"}},"explanation":"ok"}`
		spec, _, err := ParsePlan(js)
		if err != nil {
			t.Fatalf("%q: %v", in, err)
		}
		if spec.Color.LUT != want {
			t.Errorf("%q -> %q, want %q", in, spec.Color.LUT, want)
		}
	}
}

func TestGlowSpec(t *testing.T) {
	s, err := parse(t, `{"ai":{"glow":{}}}`)
	if err != nil || s.AI.Glow.Color != "#ffb43c" || s.AI.Glow.Intensity != 0.8 || s.AI.Glow.Size != 18 {
		t.Fatalf("defaults: %+v %v", s, err)
	}
	s, err = parse(t, `{"ai":{"glow":{"color":"#00ff00","intensity":5,"size":999}}}`)
	if err != nil || s.AI.Glow.Intensity != 1 || s.AI.Glow.Size != 60 {
		t.Fatalf("clamp: %+v %v", s, err)
	}
	if _, err := parse(t, `{"ai":{"glow":{"color":"gold"}}}`); err == nil {
		t.Fatal("non-hex colour accepted")
	}
	if got := strings.Join(s.Stages(), ","); got != "gpu,post" {
		t.Fatalf("stages %s", got)
	}
}

func TestVideoBackgroundSpec(t *testing.T) {
	id := "6f1d2c3e-1111-4222-8333-444455556666"
	s, err := parse(t, `{"ai":{"remove_bg":{"background":{"kind":"video","video_id":"`+id+`","key":"videos/other-users/secret.mp4"}}}}`)
	if err != nil {
		t.Fatal(err)
	}
	bg := s.AI.RemoveBG.Background
	if bg.VideoID != id || bg.Key != "" {
		t.Fatalf("client-supplied key must be dropped: %+v", bg)
	}
	for _, js := range []string{
		`{"ai":{"remove_bg":{"background":{"kind":"video"}}}}`,
		`{"ai":{"remove_bg":{"background":{"kind":"video","video_id":"not-a-uuid"}}}}`,
		`{"reframe":{"mode":"blur"},"ai":{"remove_bg":{"background":{"kind":"video","video_id":"` + id + `"}}}}`,
	} {
		if _, err := parse(t, js); err == nil {
			t.Errorf("accepted %s", js)
		}
	}
}

func TestVideoBackgroundPosition(t *testing.T) {
	id := "6f1d2c3e-1111-4222-8333-444455556666"
	s, err := parse(t, `{"ai":{"remove_bg":{"background":{"kind":"video","video_id":"`+id+`","x":-3,"y":0.25,"zoom":99}}}}`)
	if err != nil {
		t.Fatal(err)
	}
	bg := s.AI.RemoveBG.Background
	if *bg.X != 0 || *bg.Y != 0.25 || *bg.Zoom != 4 {
		t.Fatalf("not clamped: x=%v y=%v zoom=%v", *bg.X, *bg.Y, *bg.Zoom)
	}
	s, err = parse(t, `{"ai":{"remove_bg":{"background":{"kind":"video","video_id":"`+id+`","zoom":0.2}}}}`)
	if err != nil || *s.AI.RemoveBG.Background.Zoom != 1 || s.AI.RemoveBG.Background.X != nil {
		t.Fatalf("zoom floor / absent x: %+v %v", s.AI.RemoveBG.Background, err)
	}
}
