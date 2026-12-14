// Package config loads service settings from environment variables.
//
// Names and defaults mirror the former Python (pydantic-settings) service, so the
// existing ConfigMap/Secret in k3s/admin/naebalus.yml works unchanged.
package config

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type Config struct {
	HTTPAddr string

	DatabaseURL string

	S3Endpoint  string
	S3AccessKey string
	S3SecretKey string
	S3Bucket    string
	S3Secure    bool

	TikTokActiveCreators int
	TikTokClientKey      string
	TikTokClientSecret   string
	TikTokRedirectURI    string

	// YouTube (Google OAuth web client). Empty client id/secret disables YouTube.
	GoogleClientID     string
	GoogleClientSecret string
	GoogleRedirectURI  string

	LtidPublicURL    string
	LtidInternalURL  string
	LtidClientID     string
	LtidClientSecret string

	FrontendURL   string
	EncryptionKey string

	SchedulerIntervalSec int

	OTelServiceName string
	OTelEndpoint    string

	JWTSecretKey           string
	JWTAccessExpireMinutes int
	JWTRefreshExpireDays   int

	SMTPHost      string
	SMTPPort      int
	SMTPUsername  string
	SMTPPassword  string
	SMTPFromEmail string
	SMTPUseTLS    bool

	// Refresh the TikTok access token when it expires within this many seconds.
	TokenRefreshBufferSec int
	// Public URL prefix that TikTok pulls videos from (PULL_FROM_URL).
	MediaPublicBaseURL string
	MediaURLTTLHours   int
	// How long a claimed schedule is leased before it is considered stuck.
	PublishClaimLeaseSec int
	PublishBatchSize     int
	// How long to keep polling TikTok before marking a post as unconfirmed.
	PublishStatusTimeoutHours int

	// AI video editor (EDITOR.md). EditorInternalAddr is the cluster-only listener for the GPU
	// worker ("" disables the GPU stage); an empty OpenRouter key disables the text planner.
	EditorInternalAddr   string
	OpenRouterAPIKey     string
	OpenRouterModel      string
	AnthropicAPIKey      string
	AnthropicModel       string
	EditorLLMProvider    string
	EditorLLMEffort      string
	EditorCPUConcurrency int
	EditorLUTDir         string
}

const defaultJWTSecret = "change-me-in-production"

func Load() (*Config, error) {
	var errs []string
	str := func(key, def string) string {
		if v, ok := os.LookupEnv(key); ok && v != "" {
			return v
		}
		return def
	}
	integer := func(key string, def, min int) int {
		raw, ok := os.LookupEnv(key)
		if !ok || raw == "" {
			return def
		}
		n, err := strconv.Atoi(strings.TrimSpace(raw))
		if err != nil {
			errs = append(errs, fmt.Sprintf("%s: not an integer: %q", key, raw))
			return def
		}
		if n < min {
			errs = append(errs, fmt.Sprintf("%s: must be >= %d", key, min))
			return def
		}
		return n
	}
	boolean := func(key string, def bool) bool {
		raw, ok := os.LookupEnv(key)
		if !ok || raw == "" {
			return def
		}
		v, err := strconv.ParseBool(strings.TrimSpace(raw))
		if err != nil {
			errs = append(errs, fmt.Sprintf("%s: not a boolean: %q", key, raw))
			return def
		}
		return v
	}

	internalAddr := ":8001"
	if v, ok := os.LookupEnv("EDITOR_INTERNAL_ADDR"); ok {
		internalAddr = strings.TrimSpace(v)
	}

	c := &Config{
		HTTPAddr:    str("HTTP_ADDR", ":8000"),
		DatabaseURL: NormalizeDatabaseURL(str("DATABASE_URL", "postgresql://naeb:password@localhost:5432/naeb")),

		S3Endpoint:  str("S3_ENDPOINT", "minio:9000"),
		S3AccessKey: str("S3_ACCESS_KEY", "minioadmin"),
		S3SecretKey: str("S3_SECRET_KEY", "minioadmin"),
		S3Bucket:    str("S3_BUCKET", "naeb"),
		S3Secure:    boolean("S3_SECURE", false),

		TikTokActiveCreators: integer("TIKTOK_ACTIVE_CREATOR_CAP", 5, 1),
		TikTokClientKey:      os.Getenv("TIKTOK_CLIENT_KEY"),
		TikTokClientSecret:   os.Getenv("TIKTOK_CLIENT_SECRET"),
		TikTokRedirectURI:    str("TIKTOK_REDIRECT_URI", "https://www.quedula.me/api/auth/tiktok/callback"),

		GoogleClientID:     os.Getenv("GOOGLE_CLIENT_ID"),
		GoogleClientSecret: os.Getenv("GOOGLE_CLIENT_SECRET"),
		GoogleRedirectURI:  str("GOOGLE_REDIRECT_URI", "https://www.quedula.me/api/auth/youtube/callback"),

		LtidPublicURL:    strings.TrimRight(str("LTID_PUBLIC_URL", "https://auth.legendary-trio.me"), "/"),
		LtidInternalURL:  strings.TrimRight(str("LTID_INTERNAL_URL", str("LTID_PUBLIC_URL", "https://auth.legendary-trio.me")), "/"),
		LtidClientID:     str("LTID_CLIENT_ID", "quedula"),
		LtidClientSecret: os.Getenv("LTID_CLIENT_SECRET"),

		FrontendURL:   strings.TrimRight(str("FRONTEND_URL", "https://www.quedula.me"), "/"),
		EncryptionKey: os.Getenv("ENCRYPTION_KEY"),

		SchedulerIntervalSec: integer("SCHEDULER_INTERVAL_SEC", 30, 1),

		OTelServiceName: str("OTEL_SERVICE_NAME", "naebalus"),
		OTelEndpoint:    str("OTEL_EXPORTER_OTLP_ENDPOINT", "http://tempo.monitoring.svc:4317"),

		JWTSecretKey:           str("JWT_SECRET_KEY", defaultJWTSecret),
		JWTAccessExpireMinutes: integer("JWT_ACCESS_TOKEN_EXPIRE_MINUTES", 15, 1),
		JWTRefreshExpireDays:   integer("JWT_REFRESH_TOKEN_EXPIRE_DAYS", 7, 1),

		SMTPHost:      str("SMTP_HOST", "mailserver-mail.mail.svc"),
		SMTPPort:      integer("SMTP_PORT", 587, 1),
		SMTPUsername:  os.Getenv("SMTP_USERNAME"),
		SMTPPassword:  os.Getenv("SMTP_PASSWORD"),
		SMTPFromEmail: str("SMTP_FROM_EMAIL", "noreply@legendary-trio.me"),
		SMTPUseTLS:    boolean("SMTP_USE_TLS", true),

		TokenRefreshBufferSec: integer("TOKEN_REFRESH_BUFFER_SEC", 600, 0),
		MediaPublicBaseURL:    str("MEDIA_PUBLIC_BASE_URL", "https://www.quedula.me/api/media/"),
		MediaURLTTLHours:      integer("MEDIA_URL_TTL_HOURS", 24, 1),

		PublishClaimLeaseSec:      integer("PUBLISH_CLAIM_LEASE_SEC", 600, 60),
		PublishBatchSize:          integer("PUBLISH_BATCH_SIZE", 5, 1),
		PublishStatusTimeoutHours: integer("PUBLISH_STATUS_TIMEOUT_HOURS", 24, 1),

		EditorInternalAddr:   internalAddr,
		OpenRouterAPIKey:     os.Getenv("OPENROUTER_API_KEY"),
		OpenRouterModel:      str("OPENROUTER_MODEL", "anthropic/claude-sonnet-4.5"),
		AnthropicAPIKey:      os.Getenv("ANTHROPIC_API_KEY"),
		AnthropicModel:       str("ANTHROPIC_MODEL", "claude-sonnet-5-5"),
		EditorLLMProvider:    str("EDITOR_LLM_PROVIDER", "openrouter"),
		EditorLLMEffort:      os.Getenv("EDITOR_LLM_EFFORT"),
		EditorCPUConcurrency: integer("EDITOR_CPU_CONCURRENCY", 1, 1),
		EditorLUTDir:         str("EDITOR_LUT_DIR", filepath.Join(os.TempDir(), "naeb-luts")),
	}
	if len(errs) > 0 {
		return nil, fmt.Errorf("invalid configuration: %s", strings.Join(errs, "; "))
	}
	return c, nil
}

// InsecureJWTSecret reports whether the default (unsafe) JWT secret is in use.
func (c *Config) InsecureJWTSecret() bool { return c.JWTSecretKey == defaultJWTSecret }

// NormalizeDatabaseURL converts the SQLAlchemy-style URL kept in the k8s secret
// (postgresql+asyncpg://...) into a plain libpq/pgx URL.
func NormalizeDatabaseURL(raw string) string {
	for _, p := range []string{"postgresql+asyncpg://", "postgres+asyncpg://", "postgresql+psycopg://"} {
		if strings.HasPrefix(raw, p) {
			return "postgresql://" + strings.TrimPrefix(raw, p)
		}
	}
	return raw
}
