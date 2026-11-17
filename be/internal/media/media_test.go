package media

import "testing"

func TestParseDuration(t *testing.T) {
	cases := []struct {
		in   string
		want int
		ok   bool
	}{
		{"12.1\n", 13, true},
		{"30.000000", 30, true},
		{"0.2", 1, true},
		{"", 0, false},
		{"N/A", 0, false},
		{"0", 0, false},
		{"-3", 0, false},
		{"NaN", 0, false},
	}
	for _, c := range cases {
		got, ok := ParseDuration(c.in)
		if got != c.want || ok != c.ok {
			t.Errorf("ParseDuration(%q) = %d, %v; want %d, %v", c.in, got, ok, c.want, c.ok)
		}
	}
}
