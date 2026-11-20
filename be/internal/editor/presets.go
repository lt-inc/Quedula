package editor

// Preset is a ready-made grade shown as a chip in the UI.
type Preset struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Color       Color  `json:"color"`
}

func grade(f func(c *Color)) Color {
	c := NeutralColor()
	f(&c)
	return c
}

// Presets returns the built-in grades.
func Presets() []Preset {
	return []Preset{
		{"enhance", "Auto Enhance", "Чистая картинка: чуть контраста, живые цвета, мягкие тени", grade(func(c *Color) {
			c.Contrast, c.Saturation, c.Vibrance, c.Shadows, c.Highlights, c.Sharpen = 1.08, 1.08, 0.3, 0.15, -0.1, 0.2
		})},
		{"cinematic", "Cinematic", "Кино: мягкая S-кривая, холодные тени и тёплые света", grade(func(c *Color) {
			c.LUT, c.LUTStrength, c.Contrast, c.Vignette, c.Grain = "cinematic", 1, 1.05, 0.25, 0.1
		})},
		{"blockbuster", "Blockbuster", "Бирюзовый и оранжевый, как в голливудских трейлерах", grade(func(c *Color) {
			c.LUT, c.LUTStrength, c.Vignette = "teal_orange", 0.9, 0.2
		})},
		{"sunset", "Golden Hour", "Тёплое закатное освещение", grade(func(c *Color) {
			c.LUT, c.LUTStrength, c.Temperature, c.Highlights = "golden_hour", 1, 0.25, -0.1
		})},
		{"moody", "Moody", "Тёмный холодный настрой", grade(func(c *Color) {
			c.LUT, c.LUTStrength, c.Contrast, c.Vignette, c.Grain = "moody_blue", 1, 1.1, 0.4, 0.15
		})},
		{"pop", "Vivid Pop", "Яркие насыщенные цвета для лайфстайла и еды", grade(func(c *Color) {
			c.LUT, c.LUTStrength, c.Vibrance, c.Sharpen = "vivid_pop", 0.7, 0.3, 0.3
		})},
		{"vintage", "Vintage Film", "Плёнка: подъём чёрных, зерно, виньетка", grade(func(c *Color) {
			c.LUT, c.LUTStrength, c.Grain, c.Vignette = "warm_film", 1, 0.3, 0.3
		})},
		{"matte", "Faded Matte", "Матовый выцветший look", grade(func(c *Color) {
			c.LUT, c.LUTStrength = "faded_matte", 1
		})},
		{"cyberpunk", "Cyberpunk", "Неоновые пурпур и циан", grade(func(c *Color) {
			c.LUT, c.LUTStrength, c.Contrast = "cyberpunk", 0.85, 1.05
		})},
		{"bw", "Black & White", "Контрастная ч/б", grade(func(c *Color) {
			c.LUT, c.LUTStrength, c.Grain = "bw_contrast", 1, 0.15
		})},
	}
}
