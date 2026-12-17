package editor

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestClipExport(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("requires ffmpeg")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	dir := t.TempDir()
	in, out := filepath.Join(dir, "input.mp4"), filepath.Join(dir, "clip.mp4")
	if b, err := exec.CommandContext(ctx, "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:duration=6", "-f", "lavfi", "-i", "sine=duration=6", "-c:v", "libx264", in).CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, b)
	}
	probe, err := ProbeFile(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	moments, err := FindMoments(ctx, in, probe, 2)
	if err != nil || len(moments) < 2 {
		t.Fatalf("%v %v", moments, err)
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 720, 1280))); err != nil {
		t.Fatal(err)
	}
	spec := Spec{Trim: &Trim{Start: 1, End: 3}, ClipFrame: buf.Bytes()}
	if err := spec.Normalize(IsLUT); err != nil {
		t.Fatal(err)
	}
	if _, err := RenderPre(ctx, &spec, in, out, probe, nil); err != nil {
		t.Fatal(err)
	}
	clip, err := ProbeFile(ctx, out)
	if err != nil || clip.Width != 720 || clip.Height != 1280 || !clip.HasAudio || clip.Duration < 1.9 || clip.Duration > 2.1 {
		t.Fatalf("%+v %v", clip, err)
	}
}

func TestClipFramingSpec(t *testing.T) {
	var frame bytes.Buffer
	if err := png.Encode(&frame, image.NewGray(image.Rect(0, 0, 720, 1280))); err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"", "fit", "fill", "not-a-mode"} {
		input := Spec{Trim: &Trim{Start: 2, End: 3}, ClipFrame: frame.Bytes(), Framing: mode}
		raw, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		if mode == "" && bytes.Contains(raw, []byte(`"framing"`)) {
			t.Error("legacy clip gained a framing field")
		}
		spec, err := Parse(raw, IsLUT)
		if mode == "not-a-mode" {
			if err == nil {
				t.Error("accepted unknown framing")
			}
			continue
		}
		if err != nil || spec.Framing != mode {
			t.Fatalf("framing %q did not round-trip: %v", mode, err)
		}
	}
	if _, err := Parse([]byte(`{"trim":{"start":2,"end":3},"framing":"fill"}`), IsLUT); err == nil {
		t.Error("accepted clip framing on an ordinary trim")
	}
}

func TestClipFillCropsCenter(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("requires ffmpeg")
	}
	var frame bytes.Buffer
	if err := png.Encode(&frame, image.NewGray(image.Rect(0, 0, 720, 1280))); err != nil {
		t.Fatal(err)
	}
	// A white centre rectangle with the exact display aspect ratio of the
	// viewport should cover it entirely, while the rest of the frame stays black.
	for _, tc := range []struct{ name, source string }{
		{"landscape", "352x176,drawbox=104:0:144:176:white:fill"},
		{"portrait", "144x352,drawbox=0:88:144:176:white:fill"},
		{"square", "176x176,drawbox=16:0:144:176:white:fill"},
		{"anamorphic", "176x176,drawbox=52:0:72:176:white:fill,setsar=2/1"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			dir := t.TempDir()
			in, out := filepath.Join(dir, "in.mp4"), filepath.Join(dir, "out.mp4")
			src := "color=black:r=5:d=1:s=" + tc.source
			if b, err := exec.CommandContext(ctx, "ffmpeg", "-v", "error", "-f", "lavfi", "-i", src, "-c:v", "libx264", "-threads", "1", in).CombinedOutput(); err != nil {
				t.Fatalf("source: %v %s", err, b)
			}
			probe, err := ProbeFile(ctx, in)
			if err != nil {
				t.Fatal(err)
			}
			spec := Spec{Trim: &Trim{End: 1}, ClipFrame: frame.Bytes(), Framing: "fill"}
			if _, err := RenderPre(ctx, &spec, in, out, probe, nil); err != nil {
				t.Fatal(err)
			}
			pixels, err := exec.CommandContext(ctx, "ffmpeg", "-v", "error", "-threads", "1", "-i", out, "-frames:v", "1", "-pix_fmt", "gray", "-f", "rawvideo", "-").Output()
			if err != nil || len(pixels) != 720*1280 {
				t.Fatalf("decode: %v, got %d pixels", err, len(pixels))
			}
			for _, x := range []int{20, 360, 700} {
				for _, y := range []int{180, 220, 640, 1060, 1120} {
					inside := y >= 200 && y < 1080
					if p := pixels[y*720+x]; (p > 128) != inside {
						t.Errorf("pixel (%d,%d) = %d, want white: %v", x, y, p, inside)
					}
				}
			}
		})
	}
}
