// Package media probes videos and extracts thumbnails with ffprobe/ffmpeg.
package media

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

const execTimeout = 2 * time.Minute

// ParseDuration converts ffprobe's `format=duration` output to rounded-up seconds.
// It returns false for empty, invalid or non-positive values.
func ParseDuration(raw string) (int, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, false
	}
	d, err := strconv.ParseFloat(raw, 64)
	if err != nil || math.IsNaN(d) || math.IsInf(d, 0) || d <= 0 {
		return 0, false
	}
	return int(math.Ceil(d)), true
}

// ProbeDuration returns the video duration in whole seconds (rounded up).
func ProbeDuration(ctx context.Context, path string) (int, error) {
	ctx, cancel := context.WithTimeout(ctx, execTimeout)
	defer cancel()
	var stderr bytes.Buffer
	cmd := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-show_entries", "format=duration",
		"-of", "default=noprint_wrappers=1:nokey=1", path)
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return 0, fmt.Errorf("ffprobe: %w: %s", err, strings.TrimSpace(stderr.String()))
	}
	sec, ok := ParseDuration(string(out))
	if !ok {
		return 0, errors.New("ffprobe returned no usable duration")
	}
	return sec, nil
}

// Thumbnail extracts a JPEG frame (at 1s, falling back to the first frame).
func Thumbnail(ctx context.Context, videoPath string) ([]byte, error) {
	out := videoPath + "_thumb.jpg"
	defer os.Remove(out)
	for _, seek := range []string{"1", "0"} {
		cctx, cancel := context.WithTimeout(ctx, execTimeout)
		cmd := exec.CommandContext(cctx, "ffmpeg", "-y", "-ss", seek, "-i", videoPath,
			"-vframes", "1", "-q:v", "3", "-f", "image2", out)
		err := cmd.Run()
		cancel()
		if err == nil {
			if b, rerr := os.ReadFile(out); rerr == nil && len(b) > 0 {
				return b, nil
			}
		}
	}
	return nil, errors.New("ffmpeg failed to generate a thumbnail")
}
