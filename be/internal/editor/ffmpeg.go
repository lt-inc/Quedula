package editor

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// Probe is what the editor needs to know about a media file.
type Probe struct {
	Duration float64
	HasAudio bool
	Width    int
	Height   int
}

// ProbeFile runs ffprobe.
func ProbeFile(ctx context.Context, path string) (*Probe, error) {
	out, err := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-show_entries",
		"format=duration:stream=codec_type,width,height", "-of", "json", path).Output()
	if err != nil {
		return nil, fmt.Errorf("ffprobe: %w", err)
	}
	var doc struct {
		Format struct {
			Duration string `json:"duration"`
		} `json:"format"`
		Streams []struct {
			CodecType string `json:"codec_type"`
			Width     int    `json:"width"`
			Height    int    `json:"height"`
		} `json:"streams"`
	}
	if err := json.Unmarshal(out, &doc); err != nil {
		return nil, fmt.Errorf("ffprobe output: %w", err)
	}
	p := &Probe{}
	p.Duration, _ = strconv.ParseFloat(doc.Format.Duration, 64)
	for _, s := range doc.Streams {
		switch s.CodecType {
		case "audio":
			p.HasAudio = true
		case "video":
			if p.Width == 0 {
				p.Width, p.Height = s.Width, s.Height
			}
		}
	}
	if p.Width == 0 || p.Duration <= 0 {
		return nil, errors.New("file has no video stream or duration")
	}
	return p, nil
}

func f(v float64) string { return strconv.FormatFloat(v, 'f', 4, 64) }

// ColorFilters builds the ffmpeg chain for a grade. lutPath is the .cube file for c.LUT.
func ColorFilters(c *Color, lutPath string) []string {
	var out []string
	if c.Brightness != 0 || c.Contrast != 1 || c.Saturation != 1 || c.Gamma != 1 {
		out = append(out, fmt.Sprintf("eq=brightness=%s:contrast=%s:saturation=%s:gamma=%s",
			f(c.Brightness), f(c.Contrast), f(c.Saturation), f(c.Gamma)))
	}
	if c.Temperature != 0 || c.Tint != 0 {
		t, g := c.Temperature, -c.Tint
		out = append(out, fmt.Sprintf(
			"colorbalance=rs=%s:gs=%s:bs=%s:rm=%s:gm=%s:bm=%s:rh=%s:gh=%s:bh=%s",
			f(t*0.12), f(g*0.1), f(-t*0.12), f(t*0.2), f(g*0.18), f(-t*0.2), f(t*0.12), f(g*0.1), f(-t*0.12)))
	}
	if c.Shadows != 0 || c.Highlights != 0 {
		out = append(out, fmt.Sprintf("curves=all='0/0 0.25/%s 0.75/%s 1/1'",
			f(clamp(0.25+c.Shadows*0.12, 0.05, 0.45)), f(clamp(0.75+c.Highlights*0.12, 0.55, 0.95))))
	}
	if c.Vibrance != 0 {
		out = append(out, "vibrance=intensity="+f(c.Vibrance*1.5))
	}
	if c.LUT != "" && lutPath != "" {
		// Escape Windows drive letters through both FFmpeg filter parsers.
		lutPath = strings.ReplaceAll(filepath.ToSlash(lutPath), ":", `\\:`)
		out = append(out, "lut3d=file="+lutPath)
	}
	if c.Vignette > 0 {
		out = append(out, "vignette=angle="+f(math.Pi/2-c.Vignette*(math.Pi/2-math.Pi/8)))
	}
	if c.Sharpen > 0 {
		out = append(out, "unsharp=5:5:"+f(c.Sharpen*1.5)+":5:5:0")
	}
	if c.Grain > 0 {
		out = append(out, "noise=alls="+strconv.Itoa(int(c.Grain*25))+":allf=t+u")
	}
	return out
}

func (s *LUTStore) colorChain(c *Color) ([]string, error) {
	lutPath := ""
	if c.LUT != "" {
		p, err := s.Path(c.LUT, c.LUTStrength)
		if err != nil {
			return nil, err
		}
		lutPath = p
	}
	return ColorFilters(c, lutPath), nil
}

// RenderPreview applies only the colour grade to a single JPEG frame.
func (s *LUTStore) RenderPreview(ctx context.Context, spec *Spec, jpeg []byte) ([]byte, error) {
	if spec.Color == nil && spec.Custom == nil {
		return jpeg, nil
	}
	var chain []string
	if spec.Color != nil {
		var err error
		if chain, err = s.colorChain(spec.Color); err != nil {
			return nil, err
		}
	}
	if spec.Custom != nil {
		chain = append(chain, spec.Custom.VF)
	}
	cmd := exec.CommandContext(ctx, "ffmpeg", "-hide_banner", "-nostdin", "-v", "error",
		"-f", "image2pipe", "-i", "pipe:0", "-vf", strings.Join(chain, ","),
		"-frames:v", "1", "-q:v", "3", "-pix_fmt", "yuvj420p", "-f", "mjpeg", "pipe:1")
	cmd.Stdin = bytes.NewReader(jpeg)
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("ffmpeg preview: %w: %s", err, tail(stderr.String()))
	}
	return stdout.Bytes(), nil
}

func tail(s string) string {
	s = strings.TrimSpace(s)
	if len(s) > 600 {
		s = s[len(s)-600:]
	}
	return s
}

type segment struct{ start, end float64 }

var (
	reSilStart = regexp.MustCompile(`silence_start: (-?[\d.]+)`)
	reSilEnd   = regexp.MustCompile(`silence_end: (-?[\d.]+)`)
)

// detectKeep finds the speech segments of the (already trimmed) input window.
func detectKeep(ctx context.Context, in string, ss, window float64, cs *CutSilence) ([]segment, error) {
	args := []string{"-hide_banner", "-nostdin"}
	if ss > 0 {
		args = append(args, "-ss", f(ss))
	}
	args = append(args, "-t", f(window), "-i", in, "-vn",
		"-af", fmt.Sprintf("silencedetect=noise=%.0fdB:d=%s", cs.ThresholdDB, f(cs.MinSilence)), "-f", "null", "-")
	out, err := exec.CommandContext(ctx, "ffmpeg", args...).CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("silencedetect: %w: %s", err, tail(string(out)))
	}
	var silences []segment
	cur := -1.0
	sc := bufio.NewScanner(bytes.NewReader(out))
	sc.Buffer(make([]byte, 1<<20), 1<<20)
	for sc.Scan() {
		line := sc.Text()
		if m := reSilStart.FindStringSubmatch(line); m != nil {
			cur, _ = strconv.ParseFloat(m[1], 64)
		}
		if m := reSilEnd.FindStringSubmatch(line); m != nil && cur >= 0 {
			end, _ := strconv.ParseFloat(m[1], 64)
			silences = append(silences, segment{math.Max(cur, 0), end})
			cur = -1
		}
	}
	if cur >= 0 { // silence runs to the end of the window
		silences = append(silences, segment{cur, window})
	}
	const pad, minKeep = 0.06, 0.1
	var keep []segment
	pos := 0.0
	for _, sil := range silences {
		if s, e := pos, sil.start+pad; e-s >= minKeep {
			keep = append(keep, segment{s, math.Min(e, window)})
		}
		pos = math.Max(pos, sil.end-pad)
	}
	if window-pos >= minKeep {
		keep = append(keep, segment{pos, window})
	}
	return keep, nil
}

func selectExpr(keep []segment) string {
	parts := make([]string, len(keep))
	for i, k := range keep {
		parts[i] = fmt.Sprintf("between(t,%s,%s)", f(k.start), f(k.end))
	}
	return "'" + strings.Join(parts, "+") + "'"
}

func reframeFilter(mode string) string {
	switch mode {
	case "crop":
		return "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920"
	case "fit":
		return "scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2," +
			"pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black"
	default: // blur
		return "split[bgsrc][fgsrc];" +
			"[bgsrc]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:6[bg];" +
			"[fgsrc]scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2[fg];" +
			"[bg][fg]overlay=(W-w)/2:(H-h)/2"
	}
}

const evenDims = "scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p"

// RenderPre runs the pre stage: trim, cut_silence, speed, reframe, denoise.
// It returns the duration of the produced video.
func RenderPre(ctx context.Context, spec *Spec, in, out string, p *Probe, onProgress func(float64)) (float64, error) {
	ss, window := 0.0, p.Duration
	if t := spec.Trim; t != nil {
		ss = t.Start
		if ss >= p.Duration-0.1 {
			return 0, ValidationError("trim.start is beyond the end of the video")
		}
		window = math.Min(t.End, p.Duration) - ss
	}
	if len(spec.ClipFrame) > 0 {
		return window, renderClip(ctx, spec.ClipFrame, in, out, ss, window, onProgress)
	}
	var vf, af []string
	outDur := window
	if cs := spec.CutSilence; cs != nil && p.HasAudio {
		keep, err := detectKeep(ctx, in, ss, window, cs)
		if err != nil {
			return 0, err
		}
		if len(keep) == 0 {
			return 0, ValidationError("cut_silence found no speech in the video")
		}
		if !(len(keep) == 1 && keep[0].start <= 0.01 && keep[0].end >= window-0.01) {
			sel := selectExpr(keep)
			vf = append(vf, "select="+sel, "setpts=N/FRAME_RATE/TB")
			af = append(af, "aselect="+sel, "asetpts=N/SR/TB")
			outDur = 0
			for _, k := range keep {
				outDur += k.end - k.start
			}
		}
	}
	if sp := spec.Speed; sp != nil {
		vf = append(vf, "setpts=PTS/"+f(*sp))
		af = append(af, "atempo="+f(*sp))
		outDur /= *sp
	}
	if r := spec.Reframe; r != nil {
		vf = append(vf, reframeFilter(r.Mode))
	}
	if d := spec.Denoise; d != nil {
		ls := 1 + 7**d
		vf = append(vf, fmt.Sprintf("hqdn3d=%s:%s:%s:%s", f(ls), f(ls*0.75), f(ls*1.5), f(ls*1.1)))
	}
	vf = append(vf, evenDims)
	if err := encode(ctx, in, out, ss, window, vf, af, p.HasAudio, outDur, onProgress); err != nil {
		return 0, err
	}
	return outDur, nil
}

// RenderPost runs the post stage: colour, fade, audio. With no post operations it remuxes.
func (s *LUTStore) RenderPost(ctx context.Context, spec *Spec, in, out string, p *Probe, onProgress func(float64)) error {
	if !spec.needsPost() {
		return runFFmpeg(ctx, []string{"-i", in, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy",
			"-movflags", "+faststart", out}, p.Duration, onProgress)
	}
	var vf, af []string
	if c := spec.Color; c != nil {
		chain, err := s.colorChain(c)
		if err != nil {
			return err
		}
		vf = append(vf, chain...)
	}
	if c := spec.Custom; c != nil {
		vf = append(vf, c.VF)
	}
	if fd := spec.Fade; fd != nil {
		if fd.In > 0 && p.Duration > fd.In {
			vf = append(vf, "fade=t=in:st=0:d="+f(fd.In))
			af = append(af, "afade=t=in:st=0:d="+f(fd.In))
		}
		if fd.Out > 0 && p.Duration > fd.Out {
			st := f(p.Duration - fd.Out)
			vf = append(vf, "fade=t=out:st="+st+":d="+f(fd.Out))
			af = append(af, "afade=t=out:st="+st+":d="+f(fd.Out))
		}
	}
	if a := spec.Audio; a != nil {
		var pre []string
		if a.Denoise {
			pre = append(pre, "afftdn=nr=12:nf=-40")
		}
		if a.Normalize {
			pre = append(pre, "loudnorm=I=-14:TP=-1.5:LRA=11")
		}
		af = append(pre, af...)
	}
	vf = append(vf, evenDims)
	return encode(ctx, in, out, 0, 0, vf, af, p.HasAudio, p.Duration, onProgress)
}

// encode transcodes in -> out with the given filter chains (written to filter scripts so no
// shell/quoting rules apply). window > 0 limits the input to [ss, ss+window].
func encode(ctx context.Context, in, out string, ss, window float64, vf, af []string, hasAudio bool,
	outDur float64, onProgress func(float64)) error {
	dir := filepath.Dir(out)
	args := []string{}
	if ss > 0 {
		args = append(args, "-ss", f(ss))
	}
	if window > 0 {
		args = append(args, "-t", f(window))
	}
	args = append(args, "-i", in, "-map", "0:v:0")
	vfPath := filepath.Join(dir, "vf.txt")
	if err := os.WriteFile(vfPath, []byte(strings.Join(vf, ",")), 0o600); err != nil {
		return err
	}
	args = append(args, "-filter_script:v", vfPath)
	if hasAudio {
		args = append(args, "-map", "0:a:0")
		if len(af) > 0 {
			afPath := filepath.Join(dir, "af.txt")
			if err := os.WriteFile(afPath, []byte(strings.Join(af, ",")), 0o600); err != nil {
				return err
			}
			args = append(args, "-filter_script:a", afPath)
		}
		args = append(args, "-c:a", "aac", "-b:a", "160k")
	} else {
		args = append(args, "-an")
	}
	args = append(args, "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
		"-movflags", "+faststart", out)
	return runFFmpeg(ctx, args, outDur, onProgress)
}

// runFFmpeg executes ffmpeg and reports progress (0..100) using -progress.
func runFFmpeg(ctx context.Context, args []string, outDur float64, onProgress func(float64)) error {
	full := append([]string{"-hide_banner", "-nostdin", "-y", "-v", "error", "-progress", "pipe:1", "-nostats"}, args...)
	cmd := exec.CommandContext(ctx, "ffmpeg", full...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	sc := bufio.NewScanner(stdout)
	for sc.Scan() {
		line := sc.Text()
		if v, ok := strings.CutPrefix(line, "out_time_us="); ok && outDur > 0 && onProgress != nil {
			if us, err := strconv.ParseFloat(v, 64); err == nil && us >= 0 {
				onProgress(clamp(us/1e6/outDur*100, 0, 100))
			}
		}
	}
	if err := cmd.Wait(); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("ffmpeg: %w: %s", err, tail(stderr.String()))
	}
	return nil
}
