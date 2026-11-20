package editor

// effectRecipes are tested custom-filter recipes. They are shown to the planner (so it does not
// reinvent them badly, e.g. a "duotone" that forgets to desaturate first) and are trial-rendered
// by the tests.
var effectRecipes = []struct{ Name, VF, Note string }{
	{"duotone (shadow colour -> highlight colour)",
		"hue=s=0,curves=r='0/0.12 1/1':g='0/0.02 1/0.78':b='0/0.35 1/0.72'",
		"ALWAYS desaturate first (hue=s=0), otherwise the original colours stay and you only get a pink/blue wash. Shadow RGB = the value at 0 of r/g/b, highlight RGB = the value at 1 (here violet-blue shadows, peach highlights)."},
	{"bloom (only the highlights glow)",
		"split[a][b];[b]curves=all='0/0 0.55/0 0.8/0.35 1/1',gblur=sigma=18[g];[a][g]blend=all_mode=screen:all_opacity=0.7",
		"Order matters: curves FIRST (keep only the bright parts), THEN blur; the other way round blurs everything below the threshold away and nothing glows. Shadows stay out of the glow, so the picture does not get brighter overall."},
	{"warm halation (red-orange glow around highlights)",
		"split[a][b];[b]curves=all='0/0 0.6/0 1/1',gblur=sigma=25,colorchannelmixer=rr=1:gg=0.45:bb=0.15[h];[a][h]blend=all_mode=screen:all_opacity=0.6",
		""},
	{"chromatic aberration", "rgbashift=rh=-4:bh=4", "Shift in pixels; 2..6 is subtle."},
	{"dreamy soft focus",
		"split[a][b];[b]gblur=sigma=8[s];[a][s]blend=all_mode=lighten:all_opacity=0.5", ""},
}
