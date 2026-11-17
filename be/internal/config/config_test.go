package config

import "testing"

func TestNormalizeDatabaseURL(t *testing.T) {
	cases := map[string]string{
		"postgresql+asyncpg://naeb:p@postgres.infra.svc:5432/naeb": "postgresql://naeb:p@postgres.infra.svc:5432/naeb",
		"postgres+asyncpg://u@h/db":                                "postgresql://u@h/db",
		"postgresql://u@h/db":                                      "postgresql://u@h/db",
	}
	for in, want := range cases {
		if got := NormalizeDatabaseURL(in); got != want {
			t.Errorf("NormalizeDatabaseURL(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestLoadDefaultsAndValidation(t *testing.T) {
	t.Setenv("SCHEDULER_INTERVAL_SEC", "")
	t.Setenv("PUBLISH_CLAIM_LEASE_SEC", "10") // below minimum of 60
	if _, err := Load(); err == nil {
		t.Fatal("expected validation error for PUBLISH_CLAIM_LEASE_SEC=10")
	}
	t.Setenv("PUBLISH_CLAIM_LEASE_SEC", "")
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.SchedulerIntervalSec != 30 || c.PublishBatchSize != 5 || c.TokenRefreshBufferSec != 600 {
		t.Fatalf("unexpected defaults: %+v", c)
	}
}
