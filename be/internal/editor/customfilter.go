package editor

import (
	"context"
	"fmt"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

// Custom is a free-form video effect written by the planner: an ffmpeg filtergraph that runs
// in the post stage after the colour grade. It exists so new looks do not need a deploy.
// The graph is checked against an allowlist of pure, file-free filters (see allowedFilters)
// and trial-rendered on a synthetic frame before a job is accepted.
type Custom struct {
	VF          string `json:"vf"`
	Description string `json:"description,omitempty"`
}

const (
	maxCustomLen     = 1500
	maxCustomFilters = 14
)

// allowedFilters are filters that only transform pixels. Anything that can read or write files
// or the network (movie, subtitles, lut3d, drawtext, sendcmd, metadata, ...) or change the frame
// size/rate (scale, fps, ...) is deliberately absent.
var allowedFilters = map[string]bool{
	"eq": true, "hue": true, "vibrance": true, "colorbalance": true, "colorchannelmixer": true,
	"colorlevels": true, "colortemperature": true, "curves": true, "selectivecolor": true,
	"lutrgb": true, "lutyuv": true, "negate": true,
	"unsharp": true, "smartblur": true, "gblur": true, "boxblur": true, "avgblur": true,
	"vignette": true, "noise": true, "chromashift": true, "rgbashift": true, "tmix": true,
	"tblend": true, "blend": true, "split": true, "format": true, "setsar": true,
	"fade": true, "colorize": true, "monochrome": true, "pseudocolor": true,
}

var (
	filterNameRe = regexp.MustCompile(`^[a-z0-9_]+$`)
	labelRe      = regexp.MustCompile(`\[[A-Za-z0-9_]+\]`)
	// Characters a filter argument may contain. No backslash, no $, no newline, no control chars.
	argCharsRe = regexp.MustCompile(`^[A-Za-z0-9_=:.,;'"\-+*/()<>!&|%^ ~\[\]]*$`)
	// Option names that point at files or other resources.
	badOptRe = regexp.MustCompile(`(?i)(^|[:=,\s])(file|filename|f|textfile|fontfile|stream_loop|dumpfile|csv)\s*=`)
)

// splitTop splits s on sep, ignoring separators inside single quotes.
func splitTop(s string, sep byte) []string {
	var out []string
	var b strings.Builder
	inQuote := false
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c == '\'' {
			inQuote = !inQuote
		}
		if c == sep && !inQuote {
			out = append(out, b.String())
			b.Reset()
			continue
		}
		b.WriteByte(c)
	}
	out = append(out, b.String())
	return out
}

// ValidateGraph does the lexical check: every filter is on the allowlist and no argument looks
// like a path or resource option.
func ValidateGraph(vf string) error {
	vf = strings.TrimSpace(vf)
	if vf == "" {
		return ValidationError("custom.vf is empty")
	}
	if len(vf) > maxCustomLen {
		return ValidationError(fmt.Sprintf("custom.vf is longer than %d characters", maxCustomLen))
	}
	if strings.ContainsAny(vf, "\\$`\n\r\x00") {
		return ValidationError("custom.vf contains forbidden characters")
	}
	n := 0
	for _, chain := range splitTop(vf, ';') {
		for _, f := range splitTop(chain, ',') {
			f = strings.TrimSpace(labelRe.ReplaceAllString(f, ""))
			if f == "" {
				return ValidationError("custom.vf has an empty filter")
			}
			name, args, _ := strings.Cut(f, "=")
			name = strings.TrimSpace(name)
			if !filterNameRe.MatchString(name) || !allowedFilters[name] {
				return ValidationError(fmt.Sprintf("filter %q is not allowed in custom.vf", name))
			}
			if !argCharsRe.MatchString(args) || badOptRe.MatchString(args) {
				return ValidationError(fmt.Sprintf("arguments of filter %q are not allowed", name))
			}
			if n++; n > maxCustomFilters {
				return ValidationError(fmt.Sprintf("custom.vf has more than %d filters", maxCustomFilters))
			}
		}
	}
	return nil
}

// TrialRun renders one synthetic frame through the graph, so syntax and option errors are caught
// (and can be shown to the planner) before a job is queued.
func TrialRun(ctx context.Context, vf string) error {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "ffmpeg", "-hide_banner", "-nostdin", "-v", "error",
		"-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25:duration=0.4",
		"-vf", vf+",format=yuv420p", "-frames:v", "2", "-f", "null", "-").CombinedOutput()
	if err != nil {
		return ValidationError("ffmpeg rejected custom.vf: " + tail(string(out)))
	}
	return nil
}
