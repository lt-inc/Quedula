package editor

import (
	"bytes"
	"context"
	"fmt"
	"image/png"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
)

const MaxClipSource = 3600

func (s *Spec) SourceLimit() int {
	if len(s.ClipFrame) > 0 {
		return MaxClipSource
	}
	return MaxDurationSec
}

func (s *Spec) validateClip() error {
	if s.Framing != "" && s.Framing != "fit" && s.Framing != "fill" {
		return ValidationError(`framing must be "fit" or "fill"`)
	}
	t := s.Trim
	if t == nil || t.Start < 0 || t.End-t.Start < 1 || t.End-t.Start > 60 || t.End > MaxClipSource ||
		s.HasAI() || s.needsPost() || s.CutSilence != nil || s.Reframe != nil || s.Speed != nil || s.Denoise != nil {
		return ValidationError("A framed clip requires only a trim of 1–60 seconds")
	}
	if len(s.ClipFrame) > 512<<10 {
		return ValidationError("Clip background exceeds 512 KiB")
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(s.ClipFrame))
	if err != nil || cfg.Width != 720 || cfg.Height != 1280 {
		return ValidationError("Expected a 720×1280 PNG background")
	}
	return nil
}

func (s *Spec) renderClip(ctx context.Context, in, out string, start, duration float64, progress func(float64)) error {
	// Re-encode the browser raster. Never feed an uploaded SVG or arbitrary input format to FFmpeg.
	img, err := png.Decode(bytes.NewReader(s.ClipFrame))
	if err != nil {
		return ValidationError("Invalid clip background")
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return err
	}
	path := filepath.Join(filepath.Dir(out), "frame.png")
	if err := os.WriteFile(path, buf.Bytes(), 0600); err != nil {
		return err
	}
	framing := "scale=720:880:force_original_aspect_ratio=decrease:force_divisible_by=2"
	if s.Framing == "fill" {
		// Match object-fit: cover at the source's display aspect ratio. Crop the
		// centre before scaling to bound memory even for very wide recordings.
		framing = "crop=w='min(iw,max(2,ih*720/880/sar))':h='min(ih,max(2,iw*880/720*sar))':exact=1,scale=720:880"
	}
	graph := "[0:v:0]" + framing + ",setsar=1[video];" +
		"[1:v][video]overlay=(W-w)/2:(H-h)/2:shortest=1[composite];" +
		"color=white:s=720x8:r=30[bar];[composite][bar]overlay=x='-720+720*t/" + f(duration) + "':y=1096:shortest=1"
	args := []string{"-threads", "2", "-ss", f(start), "-t", f(duration), "-i", in, "-loop", "1", "-framerate", "30", "-i", path,
		"-filter_complex_threads", "1", "-filter_complex", graph, "-map", "0:a:0?", "-t", f(duration), "-c:a", "aac", "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out}
	return runFFmpeg(ctx, args, duration, progress)
}

type Moment struct {
	Title  string `json:"title,omitempty"`
	Start  int    `json:"start"`
	End    int    `json:"end"`
	Signal string `json:"signal"`
	score  float64
}

// Sample mono audio and tiny grayscale frames. Long recordings with sound skip full video decoding.
func FindMoments(ctx context.Context, path string, p *Probe, length int) ([]Moment, error) {
	seconds := int(math.Floor(p.Duration))
	if seconds < 1 || p.Duration > MaxClipSource || length < 1 || length > 60 {
		return nil, ValidationError("Expected a video of 1 second to 60 minutes")
	}
	audio, motion := make([]float64, seconds), make([]float64, seconds)
	sample := func(args ...string) ([]byte, error) {
		base := []string{"-nostdin", "-v", "error", "-threads", "2", "-filter_threads", "1", "-i", path, "-t", fmt.Sprint(seconds)}
		return exec.CommandContext(ctx, "ffmpeg", append(base, args...)...).Output()
	}
	if p.HasAudio {
		data, err := sample("-vn", "-ac", "1", "-ar", "4000", "-f", "u8", "pipe:1")
		if err != nil {
			return nil, err
		}
		for i, v := range data[:min(len(data), seconds*4000)] {
			x := float64(v) - 128
			audio[i/4000] += x * x
		}
		for i := range audio {
			audio[i] = math.Sqrt(audio[i] / 4000)
		}
	}
	if seconds <= MaxDurationSec || !p.HasAudio {
		data, err := sample("-an", "-vf", "fps=2,scale=48:27,format=gray", "-f", "rawvideo", "pipe:1")
		if err != nil {
			return nil, err
		}
		const pixels = 48 * 27
		for i := pixels; i < min(len(data), seconds*2*pixels); i++ {
			motion[i/(2*pixels)] += math.Abs(float64(data[i]) - float64(data[i-pixels]))
		}
	}
	return rankMoments(audio, motion, min(length, seconds)), nil
}

func rankMoments(audio, motion []float64, length int) []Moment {
	normalize := func(values []float64) {
		peak := 0.0
		for _, v := range values {
			peak = max(peak, v)
		}
		if peak > 0 {
			for i := range values {
				values[i] /= peak
			}
		}
	}
	normalize(audio)
	normalize(motion)
	var windows []Moment
	for start := 0; start+length <= len(audio); start++ {
		m := Moment{Start: start, End: start + length, Signal: "steady"}
		var sound, change float64
		for i := start; i < m.End; i++ {
			// Reward an early hook, but leave a short lead-in before the peak.
			weight := 1 + 1/(1+math.Abs(float64(i-start-2)))
			sound += weight * audio[i]
			change += weight * motion[i]
		}
		m.score = sound + change
		if sound > change {
			m.Signal = "audio"
		} else if change > 0 {
			m.Signal = "motion"
		}
		windows = append(windows, m)
	}
	sort.SliceStable(windows, func(i, j int) bool { return windows[i].score > windows[j].score })
	var selected []Moment
next:
	for _, m := range windows {
		for _, prev := range selected {
			if m.Start < prev.End && m.End > prev.Start {
				continue next
			}
		}
		selected = append(selected, m)
		if len(selected) == 5 {
			break
		}
	}
	return selected
}
