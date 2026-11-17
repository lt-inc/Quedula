package obs

import "testing"

func TestParseEndpoint(t *testing.T) {
	cases := []struct {
		in       string
		host     string
		insecure bool
	}{
		{"http://tempo.monitoring.svc:4317", "tempo.monitoring.svc:4317", true},
		{"https://otel.example.com:4317", "otel.example.com:4317", false},
		{"tempo:4317", "tempo:4317", true},
	}
	for _, c := range cases {
		h, ins := parseEndpoint(c.in)
		if h != c.host || ins != c.insecure {
			t.Errorf("parseEndpoint(%q) = %q, %v; want %q, %v", c.in, h, ins, c.host, c.insecure)
		}
	}
}
