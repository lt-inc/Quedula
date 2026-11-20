package editor

import (
	"bufio"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sync"
)

// LUTInfo describes a built-in look.
type LUTInfo struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type rgb struct{ r, g, b float64 }

type lutDef struct {
	LUTInfo
	fn func(rgb) rgb
}

func clamp01(v float64) float64 { return math.Min(1, math.Max(0, v)) }

func luma(c rgb) float64 { return 0.2126*c.r + 0.7152*c.g + 0.0722*c.b }

func mixc(a, b rgb, t float64) rgb {
	return rgb{a.r + (b.r-a.r)*t, a.g + (b.g-a.g)*t, a.b + (b.b-a.b)*t}
}

func satc(c rgb, s float64) rgb {
	l := luma(c)
	return rgb{l + (c.r-l)*s, l + (c.g-l)*s, l + (c.b-l)*s}
}

// scurve is a smooth contrast curve; k=0 is identity.
func scurve(v, k float64) float64 {
	v = clamp01(v)
	s := v * v * (3 - 2*v)
	return v + (s-v)*k
}

func mapc(c rgb, f func(float64) float64) rgb { return rgb{f(c.r), f(c.g), f(c.b)} }

func clampc(c rgb) rgb { return rgb{clamp01(c.r), clamp01(c.g), clamp01(c.b)} }

// splitTone pushes shadows toward sh and highlights toward hi by the given amount.
func splitTone(c rgb, sh, hi rgb, amount float64) rgb {
	l := luma(c)
	wS := math.Pow(1-l, 2) * amount
	wH := math.Pow(l, 2) * amount
	return rgb{
		c.r + (sh.r-0.5)*wS + (hi.r-0.5)*wH,
		c.g + (sh.g-0.5)*wS + (hi.g-0.5)*wH,
		c.b + (sh.b-0.5)*wS + (hi.b-0.5)*wH,
	}
}

var luts = []lutDef{
	{LUTInfo{"teal_orange", "Teal & Orange"}, func(c rgb) rgb {
		c = mapc(c, func(v float64) float64 { return scurve(v, 0.5) })
		return clampc(satc(splitTone(c, rgb{0.1, 0.45, 0.55}, rgb{1, 0.62, 0.3}, 0.55), 1.1))
	}},
	{LUTInfo{"cinematic", "Cinematic"}, func(c rgb) rgb {
		c = mapc(c, func(v float64) float64 { return 0.04 + scurve(v, 0.35)*0.93 })
		return clampc(satc(splitTone(c, rgb{0.35, 0.5, 0.6}, rgb{0.95, 0.75, 0.55}, 0.3), 0.92))
	}},
	{LUTInfo{"warm_film", "Warm Film"}, func(c rgb) rgb {
		c = mapc(c, func(v float64) float64 { return 0.05 + scurve(v, 0.25)*0.9 })
		c = rgb{c.r * 1.05, c.g * 1.0, c.b * 0.9}
		return clampc(satc(c, 0.95))
	}},
	{LUTInfo{"moody_blue", "Moody Blue"}, func(c rgb) rgb {
		c = mapc(c, func(v float64) float64 { return scurve(v*0.92, 0.55) })
		return clampc(satc(splitTone(c, rgb{0.2, 0.35, 0.7}, rgb{0.6, 0.7, 0.85}, 0.45), 0.85))
	}},
	{LUTInfo{"bw_contrast", "B&W Contrast"}, func(c rgb) rgb {
		l := scurve(luma(c), 0.7)
		return rgb{l, l, l}
	}},
	{LUTInfo{"faded_matte", "Faded Matte"}, func(c rgb) rgb {
		c = mapc(c, func(v float64) float64 { return 0.1 + clamp01(v)*0.82 })
		return clampc(satc(c, 0.8))
	}},
	{LUTInfo{"vivid_pop", "Vivid Pop"}, func(c rgb) rgb {
		c = mapc(c, func(v float64) float64 { return scurve(v, 0.3) })
		return clampc(satc(c, 1.35))
	}},
	{LUTInfo{"golden_hour", "Golden Hour"}, func(c rgb) rgb {
		c = mapc(c, func(v float64) float64 { return scurve(v, 0.2) })
		c = rgb{c.r*1.1 + 0.02, c.g * 1.0, c.b * 0.78}
		return clampc(satc(c, 1.05))
	}},
	{LUTInfo{"cyberpunk", "Cyberpunk"}, func(c rgb) rgb {
		c = mapc(c, func(v float64) float64 { return scurve(v, 0.5) })
		return clampc(satc(splitTone(c, rgb{0.0, 0.7, 0.9}, rgb{1, 0.2, 0.7}, 0.7), 1.25))
	}},
}

// ListLUTs returns the built-in LUTs in display order.
func ListLUTs() []LUTInfo {
	out := make([]LUTInfo, len(luts))
	for i, l := range luts {
		out[i] = l.LUTInfo
	}
	return out
}

// IsLUT reports whether id is a built-in LUT.
func IsLUT(id string) bool {
	for _, l := range luts {
		if l.ID == id {
			return true
		}
	}
	return false
}

const lutSize = 33

// LUTStore materialises .cube files (the look blended with identity by strength) on disk.
type LUTStore struct {
	dir string
	mu  sync.Mutex
}

func NewLUTStore(dir string) *LUTStore { return &LUTStore{dir: dir} }

// Path returns a .cube file for the look at the given strength (quantised to 5%).
func (s *LUTStore) Path(id string, strength float64) (string, error) {
	var def *lutDef
	for i := range luts {
		if luts[i].ID == id {
			def = &luts[i]
		}
	}
	if def == nil {
		return "", fmt.Errorf("unknown LUT %q", id)
	}
	pct := int(math.Round(clamp(strength, 0, 1)*20)) * 5
	path := filepath.Join(s.dir, fmt.Sprintf("%s_%03d.cube", id, pct))
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := os.Stat(path); err == nil {
		return path, nil
	}
	if err := os.MkdirAll(s.dir, 0o755); err != nil {
		return "", err
	}
	tmp, err := os.CreateTemp(s.dir, "lut-*.tmp")
	if err != nil {
		return "", err
	}
	w := bufio.NewWriter(tmp)
	fmt.Fprintf(w, "TITLE \"%s\"\nLUT_3D_SIZE %d\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n", def.Name, lutSize)
	t := float64(pct) / 100
	for bi := 0; bi < lutSize; bi++ {
		for gi := 0; gi < lutSize; gi++ {
			for ri := 0; ri < lutSize; ri++ {
				in := rgb{float64(ri) / (lutSize - 1), float64(gi) / (lutSize - 1), float64(bi) / (lutSize - 1)}
				out := mixc(in, clampc(def.fn(in)), t)
				fmt.Fprintf(w, "%.6f %.6f %.6f\n", out.r, out.g, out.b)
			}
		}
	}
	err = w.Flush()
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		os.Remove(tmp.Name())
		return "", err
	}
	if err := os.Rename(tmp.Name(), path); err != nil {
		os.Remove(tmp.Name())
		return "", err
	}
	return path, nil
}
