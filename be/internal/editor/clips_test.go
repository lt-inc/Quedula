package editor

import (
	"bytes"
	"context"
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
