// Package editor implements the AI video editor: the EditSpec contract (EDITOR.md),
// ffmpeg filter building, built-in LUTs, the LLM planner and the CPU stage worker.
package editor

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"strings"

	"github.com/google/uuid"
)

// MaxDurationSec is the longest source video the editor accepts.
const MaxDurationSec = 600

// Stage names of an edit job.
const (
	StagePre  = "pre"
	StageGPU  = "gpu"
	StagePost = "post"
)

type Trim struct {
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

type CutSilence struct {
	ThresholdDB float64 `json:"threshold_db"`
	MinSilence  float64 `json:"min_silence"`
}

type Reframe struct {
	Mode string `json:"mode"`
}

type Fade struct {
	In  float64 `json:"in"`
	Out float64 `json:"out"`
}

type Audio struct {
	Normalize bool `json:"normalize"`
	Denoise   bool `json:"denoise"`
}

// Color is the grading block. Absent JSON fields keep their neutral defaults.
type Color struct {
	Brightness  float64 `json:"brightness"`
	Contrast    float64 `json:"contrast"`
	Saturation  float64 `json:"saturation"`
	Gamma       float64 `json:"gamma"`
	Temperature float64 `json:"temperature"`
	Tint        float64 `json:"tint"`
	Shadows     float64 `json:"shadows"`
	Highlights  float64 `json:"highlights"`
	Vibrance    float64 `json:"vibrance"`
	Vignette    float64 `json:"vignette"`
	Sharpen     float64 `json:"sharpen"`
	Grain       float64 `json:"grain"`
	LUT         string  `json:"lut"`
	LUTStrength float64 `json:"lut_strength"`
}

// NeutralColor returns the identity grade.
func NeutralColor() Color { return Color{Contrast: 1, Saturation: 1, Gamma: 1, LUTStrength: 1} }

func (c *Color) UnmarshalJSON(b []byte) error {
	type plain Color
	v := plain(NeutralColor())
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	*c = Color(v)
	return nil
}

// IsNeutral reports whether the grade changes nothing.
func (c Color) IsNeutral() bool {
	n := NeutralColor()
	n.LUTStrength = c.LUTStrength // irrelevant without a LUT
	return c == n && c.LUT == ""
}

// Normalize clamps the grade into range and validates the LUT id.
func (c *Color) Normalize(isLUT func(string) bool) error {
	c.Brightness = clamp(c.Brightness, -0.5, 0.5)
	c.Contrast = clamp(c.Contrast, 0.5, 2)
	c.Saturation = clamp(c.Saturation, 0, 2)
	c.Gamma = clamp(c.Gamma, 0.5, 2)
	c.Temperature = clamp(c.Temperature, -1, 1)
	c.Tint = clamp(c.Tint, -1, 1)
	c.Shadows = clamp(c.Shadows, -1, 1)
	c.Highlights = clamp(c.Highlights, -1, 1)
	c.Vibrance = clamp(c.Vibrance, 0, 1)
	c.Vignette = clamp(c.Vignette, 0, 1)
	c.Sharpen = clamp(c.Sharpen, 0, 1)
	c.Grain = clamp(c.Grain, 0, 1)
	c.LUTStrength = clamp(c.LUTStrength, 0, 1)
	if c.LUT != "" && !isLUT(c.LUT) {
		return ValidationError("unknown LUT: " + c.LUT)
	}
	if c.LUT == "" || c.LUTStrength == 0 {
		c.LUT = ""
	}
	return nil
}

type Background struct {
	Kind    string `json:"kind"` // color | blur | video
	Color   string `json:"color,omitempty"`
	Radius  int    `json:"radius,omitempty"`
	VideoID string `json:"video_id,omitempty"` // kind=video: a video of the user's library
	// Key is the object key of that video. It is filled in by the backend when the GPU worker
	// claims the job; whatever a client sends here is discarded.
	Key string `json:"key,omitempty"`
	// Position of the video inside the frame, as in CSS "cover": X,Y in 0..1 is where the visible
	// window sits in the overflow (0.5 = centred), Zoom >= 1 enlarges the video before cropping.
	X    *float64 `json:"x,omitempty"`
	Y    *float64 `json:"y,omitempty"`
	Zoom *float64 `json:"zoom,omitempty"`
}

type RemoveBG struct {
	Background Background `json:"background"`
}

// Glow is a coloured halo around the subject's silhouette (uses the RVM matte on the GPU).
type Glow struct {
	Color     string  `json:"color"`
	Intensity float64 `json:"intensity"`
	Size      float64 `json:"size"`
}

type Relight struct {
	Direction string  `json:"direction"`
	Intensity float64 `json:"intensity"`
	Warmth    float64 `json:"warmth"`
}

type Captions struct {
	Language string `json:"language"`
	Style    string `json:"style"`
}

type AI struct {
	RemoveBG *RemoveBG `json:"remove_bg,omitempty"`
	Glow     *Glow     `json:"glow,omitempty"`
	Relight  *Relight  `json:"relight,omitempty"`
	Captions *Captions `json:"captions,omitempty"`
}

// Spec is the EditSpec from EDITOR.md.
type Spec struct {
	ClipFrame  []byte      `json:"clip_frame,omitempty"`
	Framing    string      `json:"framing,omitempty"` // fit (default) or fill, only with clip_frame
	Trim       *Trim       `json:"trim,omitempty"`
	CutSilence *CutSilence `json:"cut_silence,omitempty"`
	Speed      *float64    `json:"speed,omitempty"`
	Reframe    *Reframe    `json:"reframe,omitempty"`
	Denoise    *float64    `json:"denoise,omitempty"`
	Color      *Color      `json:"color,omitempty"`
	Fade       *Fade       `json:"fade,omitempty"`
	Audio      *Audio      `json:"audio,omitempty"`
	Custom     *Custom     `json:"custom,omitempty"`
	AI         *AI         `json:"ai,omitempty"`
}

// ValidationError is a user-facing problem with a spec (HTTP 422).
type ValidationError string

func (e ValidationError) Error() string { return string(e) }

// ErrEmptySpec is returned for a spec without any operation.
const ErrEmptySpec = ValidationError("the edit is empty: choose at least one operation")

func clamp(v, lo, hi float64) float64 {
	if math.IsNaN(v) {
		return lo
	}
	return math.Min(hi, math.Max(lo, v))
}

var (
	hexColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	langCode = regexp.MustCompile(`^[a-z]{2,3}$`)
)

// Normalize clamps numeric fields into their ranges, fills defaults, drops no-op blocks and
// rejects invalid modes. isLUT reports whether a LUT id is known.
func (s *Spec) Normalize(isLUT func(string) bool) error {
	if len(s.ClipFrame) > 0 {
		return s.validateClip()
	}
	if s.Framing != "" {
		return ValidationError("framing requires clip_frame")
	}
	if t := s.Trim; t != nil {
		t.Start = math.Max(0, t.Start)
		if math.IsNaN(t.End) || t.End <= t.Start {
			return ValidationError("trim.end must be greater than trim.start")
		}
	}
	if c := s.CutSilence; c != nil {
		if c.ThresholdDB == 0 {
			c.ThresholdDB = -35
		}
		if c.MinSilence == 0 {
			c.MinSilence = 0.4
		}
		c.ThresholdDB = clamp(c.ThresholdDB, -60, -15)
		c.MinSilence = clamp(c.MinSilence, 0.15, 2)
	}
	if s.Speed != nil {
		v := clamp(*s.Speed, 0.5, 2)
		s.Speed = &v
		if v == 1 {
			s.Speed = nil
		}
	}
	if r := s.Reframe; r != nil {
		switch r.Mode {
		case "blur", "crop", "fit":
		default:
			return ValidationError(`reframe.mode must be "blur", "crop" or "fit"`)
		}
	}
	if s.Denoise != nil {
		v := clamp(*s.Denoise, 0, 1)
		s.Denoise = &v
		if v == 0 {
			s.Denoise = nil
		}
	}
	if c := s.Color; c != nil {
		if err := c.Normalize(isLUT); err != nil {
			return err
		}
		if c.IsNeutral() {
			s.Color = nil
		}
	}
	if f := s.Fade; f != nil {
		f.In = clamp(f.In, 0, 3)
		f.Out = clamp(f.Out, 0, 3)
		if f.In == 0 && f.Out == 0 {
			s.Fade = nil
		}
	}
	if a := s.Audio; a != nil && !a.Normalize && !a.Denoise {
		s.Audio = nil
	}
	if c := s.Custom; c != nil {
		c.VF = strings.TrimSpace(c.VF)
		if c.VF == "" {
			s.Custom = nil
		} else if err := ValidateGraph(c.VF); err != nil {
			return err
		}
		if s.Custom != nil && len(s.Custom.Description) > 300 {
			s.Custom.Description = string([]rune(s.Custom.Description)[:300])
		}
	}
	if ai := s.AI; ai != nil {
		if err := ai.normalize(); err != nil {
			return err
		}
		if ai.RemoveBG == nil && ai.Glow == nil && ai.Relight == nil && ai.Captions == nil {
			s.AI = nil
		}
	}
	if s.AI != nil && s.AI.RemoveBG != nil && s.Reframe != nil && s.Reframe.Mode == "blur" {
		return ValidationError(`remove_bg cannot be combined with reframe "blur"; use "crop" or "fit"`)
	}
	if !s.hasOps() {
		return ErrEmptySpec
	}
	return nil
}

func (ai *AI) normalize() error {
	if r := ai.RemoveBG; r != nil {
		bg := &r.Background
		switch bg.Kind {
		case "color":
			if !hexColor.MatchString(bg.Color) {
				return ValidationError("remove_bg.background.color must look like #00b140")
			}
		case "blur":
			if bg.Radius == 0 {
				bg.Radius = 25
			}
			bg.Radius = int(clamp(float64(bg.Radius), 5, 60))
		case "video":
			bg.Key = ""
			if _, err := uuid.Parse(bg.VideoID); err != nil {
				return ValidationError("remove_bg.background.video_id must be the id of a library video")
			}
			for _, p := range []*float64{bg.X, bg.Y} {
				if p != nil {
					*p = clamp(*p, 0, 1)
				}
			}
			if bg.Zoom != nil {
				*bg.Zoom = clamp(*bg.Zoom, 1, 4)
			}
		default:
			return ValidationError(`remove_bg.background.kind must be "color", "blur" or "video"`)
		}
	}
	if g := ai.Glow; g != nil {
		if g.Color == "" {
			g.Color = "#ffb43c" // golden
		}
		if !hexColor.MatchString(g.Color) {
			return ValidationError("glow.color must look like #ffb43c")
		}
		if g.Intensity == 0 {
			g.Intensity = 0.8
		}
		if g.Size == 0 {
			g.Size = 18
		}
		g.Intensity = clamp(g.Intensity, 0.05, 1)
		g.Size = clamp(g.Size, 2, 60)
	}
	if r := ai.Relight; r != nil {
		switch r.Direction {
		case "left", "right", "top", "bottom", "front":
		default:
			return ValidationError("relight.direction must be left, right, top, bottom or front")
		}
		r.Intensity = clamp(r.Intensity, 0, 1)
		r.Warmth = clamp(r.Warmth, -1, 1)
	}
	if c := ai.Captions; c != nil {
		if c.Language == "" {
			c.Language = "auto"
		}
		if c.Language != "auto" && !langCode.MatchString(c.Language) {
			return ValidationError(`captions.language must be "auto" or a language code like "ru"`)
		}
		if c.Style == "" {
			c.Style = "bold"
		}
		switch c.Style {
		case "classic", "bold", "karaoke":
		default:
			return ValidationError("captions.style must be classic, bold or karaoke")
		}
	}
	return nil
}

func (s *Spec) hasOps() bool {
	return s.Trim != nil || s.CutSilence != nil || s.Speed != nil || s.Reframe != nil || s.Denoise != nil ||
		s.Color != nil || s.Fade != nil || s.Audio != nil || s.Custom != nil || s.AI != nil
}

// HasAI reports whether the GPU stage is needed.
func (s *Spec) HasAI() bool { return s.AI != nil }

func (s *Spec) needsPre() bool {
	return s.Trim != nil || s.CutSilence != nil || s.Speed != nil || s.Reframe != nil || s.Denoise != nil
}

func (s *Spec) needsPost() bool {
	return s.Color != nil || s.Fade != nil || s.Audio != nil || s.Custom != nil
}

// Stages lists the stages the job walks through, in order. The last one produces the
// final video: after the GPU stage a "post" stage always runs (a plain remux if there
// are no post operations).
func (s *Spec) Stages() []string {
	var out []string
	if s.needsPre() {
		out = append(out, StagePre)
	}
	if s.HasAI() {
		out = append(out, StageGPU)
	}
	if s.needsPost() || s.HasAI() {
		out = append(out, StagePost)
	}
	return out
}

// NextStage returns the stage after cur, or "" when cur is the last one.
func (s *Spec) NextStage(cur string) string {
	st := s.Stages()
	for i, x := range st {
		if x == cur && i+1 < len(st) {
			return st[i+1]
		}
	}
	return ""
}

var stageWeight = map[string]float64{StagePre: 25, StageGPU: 60, StagePost: 15}

// OverallProgress maps progress p (0..100) inside stage onto the whole job (0..99).
func (s *Spec) OverallProgress(stage string, p float64) int {
	p = clamp(p, 0, 100)
	var total, before, own float64
	for _, x := range s.Stages() {
		w := stageWeight[x]
		total += w
		if x == stage {
			own = w
		} else if own == 0 {
			before += w
		}
	}
	if total == 0 {
		return 0
	}
	return int(math.Min(99, (before+own*p/100)/total*100))
}

// Parse decodes and normalizes a spec.
func Parse(raw []byte, isLUT func(string) bool) (*Spec, error) {
	var s Spec
	if err := json.Unmarshal(raw, &s); err != nil {
		return nil, ValidationError(fmt.Sprintf("invalid spec: %v", err))
	}
	if err := s.Normalize(isLUT); err != nil {
		return nil, err
	}
	return &s, nil
}
