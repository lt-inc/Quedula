// Package api is the HTTP layer. Routes, payloads and error shapes match the former
// FastAPI service so the Next.js frontend works unchanged.
package api

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/lt-inc/naebalus/be/internal/config"
	"github.com/lt-inc/naebalus/be/internal/crypto"
	"github.com/lt-inc/naebalus/be/internal/editor"
	"github.com/lt-inc/naebalus/be/internal/ltid"
	"github.com/lt-inc/naebalus/be/internal/mail"
	"github.com/lt-inc/naebalus/be/internal/obs"
	"github.com/lt-inc/naebalus/be/internal/publisher"
	"github.com/lt-inc/naebalus/be/internal/storage"
	"github.com/lt-inc/naebalus/be/internal/store"
	"github.com/lt-inc/naebalus/be/internal/tiktok"
	"github.com/lt-inc/naebalus/be/internal/youtube"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
)

type Server struct {
	cfg     *config.Config
	store   *store.Store
	box     *crypto.Box
	storage *storage.Storage
	mailer  *mail.Mailer
	ltid    *ltid.Client
	pub     *publisher.Publisher
	tiktok  *tiktok.Client
	yt      *youtube.Client
	metrics *obs.Metrics
	// bg runs fire-and-forget work (e-mails); its context outlives requests.
	bg context.Context

	// AI video editor
	luts       *editor.LUTStore
	planner    *editor.Planner
	clipSem    chan struct{}
	previewSem chan struct{}
	gpuSeen    atomic.Int64 // unix nano of the last GPU worker contact
	gpuCapsMu  sync.RWMutex
	gpuCaps    []string // operations the GPU worker announced in its last claim
}

type Deps struct {
	Config  *config.Config
	Store   *store.Store
	Box     *crypto.Box
	Storage *storage.Storage
	Mailer  *mail.Mailer
	Pub     *publisher.Publisher
	TikTok  *tiktok.Client
	YouTube *youtube.Client
	Metrics *obs.Metrics
	// Background is the context for fire-and-forget work such as sending e-mails.
	Background context.Context
	LUTs       *editor.LUTStore
	Planner    *editor.Planner
}

func New(d Deps) *Server {
	return &Server{
		ltid: ltid.New(*d.Config),
		cfg:  d.Config, store: d.Store, box: d.Box, storage: d.Storage, mailer: d.Mailer,
		pub: d.Pub, tiktok: d.TikTok, yt: d.YouTube, metrics: d.Metrics, bg: d.Background,
		luts: d.LUTs, planner: d.Planner, clipSem: make(chan struct{}, 1), previewSem: make(chan struct{}, 4),
	}
}

// Handler builds the full HTTP handler: routes plus middleware.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	// ops
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.Handle("GET /metrics", promhttp.HandlerFor(s.metrics.Registry, promhttp.HandlerOpts{}))

	// auth
	mux.HandleFunc("GET /auth/methods", s.h(s.authMethods))
	mux.HandleFunc("GET /auth/ltid", s.h(s.startLtID))
	mux.HandleFunc("GET /auth/ltid/callback", s.h(s.callbackLtID))
	mux.HandleFunc("POST /auth/register", s.h(s.register))
	mux.HandleFunc("POST /auth/login", s.h(s.login))
	mux.HandleFunc("POST /auth/refresh", s.h(s.refresh))
	mux.HandleFunc("GET /auth/me", s.authed(s.me))
	mux.HandleFunc("POST /auth/logout", s.h(s.logout))
	mux.HandleFunc("PATCH /auth/profile", s.authed(s.updateProfile))
	mux.HandleFunc("POST /auth/change-password", s.authed(s.changePassword))
	mux.HandleFunc("DELETE /auth/account", s.authed(s.deleteAccount))
	mux.HandleFunc("POST /auth/forgot-password", s.h(s.forgotPassword))
	mux.HandleFunc("POST /auth/reset-password", s.h(s.resetPassword))
	mux.HandleFunc("GET /auth/verify-email", s.h(s.verifyEmail))
	mux.HandleFunc("POST /auth/resend-verification", s.authed(s.resendVerification))
	mux.HandleFunc("GET /auth/tiktok", s.authed(s.tiktokLogin))
	mux.HandleFunc("GET /auth/tiktok/callback", s.h(s.tiktokCallback))
	mux.HandleFunc("GET /auth/youtube", s.authed(s.youtubeLogin))
	mux.HandleFunc("GET /auth/youtube/callback", s.h(s.youtubeCallback))

	// accounts
	mux.HandleFunc("GET /accounts", s.authed(s.listAccounts))
	mux.HandleFunc("DELETE /accounts/{id}", s.authed(s.deleteTikTokAccount))
	mux.HandleFunc("POST /accounts/{id}/refresh", s.authed(s.refreshAccount))
	mux.HandleFunc("GET /accounts/{id}/avatar", s.h(s.avatar))

	// videos
	mux.HandleFunc("POST /videos/upload", s.authed(s.uploadVideo))
	mux.HandleFunc("GET /videos", s.authed(s.listVideos))
	mux.HandleFunc("PATCH /videos/{id}", s.authed(s.updateVideo))
	mux.HandleFunc("GET /videos/{id}/thumbnail", s.authed(s.thumbnail))
	mux.HandleFunc("GET /videos/{id}/preview", s.authed(s.preview))
	mux.HandleFunc("GET /videos/{id}/download", s.authed(s.download))
	mux.HandleFunc("DELETE /videos/{id}", s.authed(s.deleteVideo))

	mux.HandleFunc("GET /flows", s.authed(s.flows))
	mux.HandleFunc("POST /flows", s.authed(s.newFlow))
	mux.HandleFunc("POST /flows/action", s.authed(s.flowAction))
	mux.HandleFunc("POST /flows/link", s.authed(s.botLink))
	mux.HandleFunc("GET /v1/flows", s.publishingAuthed(s.flows))
	mux.HandleFunc("POST /v1/flows/queue", s.publishingAuthed(s.enqueue))
	// Publishing API settings are managed by the signed-in Quedula user.
	mux.HandleFunc("GET /auth/automation", s.authed(s.automationSettings))
	mux.HandleFunc("PATCH /auth/automation", s.authed(s.automationSettings))
	mux.HandleFunc("POST /auth/publishing/telegram", s.authed(s.telegramBonus))
	mux.HandleFunc("GET /auth/publishing", s.authed(s.publishingSettings))
	mux.HandleFunc("POST /auth/publishing/keys", s.authed(s.createPublishingKey))
	mux.HandleFunc("DELETE /auth/publishing/keys/{id}", s.authed(s.revokePublishingKey))
	mux.HandleFunc("PATCH /auth/publishing/accounts", s.authed(s.selectAPIAccounts))

	mux.HandleFunc("GET /v1/accounts", s.publishingAuthed(s.publishingAccounts))
	mux.HandleFunc("POST /v1/videos/upload", s.publishingAuthed(s.uploadVideo))
	mux.HandleFunc("POST /v1/schedules", s.publishingAuthed(s.createPublishingSchedule))
	mux.HandleFunc("GET /v1/schedules", s.publishingAuthed(s.listSchedules))
	mux.HandleFunc("GET /v1/schedules/{id}/status", s.publishingAuthed(s.scheduleStatus))
	mux.HandleFunc("PATCH /v1/schedules/{id}", s.publishingAuthed(s.updateSchedule))
	mux.HandleFunc("DELETE /v1/schedules/{id}", s.publishingAuthed(s.cancelSchedule))
	mux.HandleFunc("POST /schedules/{id}/resume", s.authed(s.resumeSchedule))

	// schedules
	mux.HandleFunc("POST /schedules", s.authed(s.createSchedule))
	mux.HandleFunc("GET /schedules", s.authed(s.listSchedules))
	mux.HandleFunc("PATCH /schedules/{id}", s.authed(s.updateSchedule))
	mux.HandleFunc("DELETE /schedules/{id}", s.authed(s.cancelSchedule))
	mux.HandleFunc("GET /schedules/{id}/status", s.authed(s.scheduleStatus))

	// AI video editor
	mux.HandleFunc("GET /editor/capabilities", s.authed(s.editorCapabilities))
	mux.HandleFunc("POST /editor/preview", s.authed(s.editorPreview))
	mux.HandleFunc("POST /editor/clips", s.authed(s.findClips))
	mux.HandleFunc("POST /editor/plan", s.authed(s.editorPlan))
	mux.HandleFunc("POST /studio/agent/step", s.authed(s.studioAgentStep))
	mux.HandleFunc("GET /editor/looks", s.authed(s.listLooks))
	mux.HandleFunc("POST /editor/looks", s.authed(s.createLook))
	mux.HandleFunc("DELETE /editor/looks/{id}", s.authed(s.deleteLook))
	mux.HandleFunc("POST /editor/jobs", s.authed(s.createEditJob))
	mux.HandleFunc("GET /editor/jobs", s.authed(s.listEditJobs))
	mux.HandleFunc("GET /editor/jobs/{id}", s.authed(s.getEditJob))
	mux.HandleFunc("DELETE /editor/jobs/{id}", s.authed(s.deleteEditJob))

	// public media link for TikTok PULL_FROM_URL (GET also serves HEAD)
	mux.HandleFunc("GET /media/{token}", s.h(s.media))

	var h http.Handler = mux
	h = s.cors(h)
	h = s.observe(h)
	h = stripAPIPrefix(h)
	h = otelhttp.NewHandler(h, "naebalus",
		otelhttp.WithFilter(traceable),
		otelhttp.WithSpanNameFormatter(func(_ string, r *http.Request) string { return r.Method }),
	)
	return recoverPanics(h)
}

// InternalHandler serves the GPU worker, control plane and ltID. It must be bound to a
// cluster-internal address only (never exposed through the ingress).
func (s *Server) InternalHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /internal/ltid/users/{id}/usage", s.ltidUsage)
	mux.HandleFunc("GET /internal/terex/requests/{key}", s.publishingAuthed(s.terexLookup))
	mux.HandleFunc("GET /internal/terex/accounts", s.publishingAuthed(s.terexAccounts))
	mux.HandleFunc("POST /internal/terex/videos", s.publishingAuthed(s.terexVideo))
	mux.HandleFunc("POST /internal/terex/schedules", s.publishingAuthed(s.createPublishingSchedule))
	mux.HandleFunc("GET /internal/terex/schedules/{id}/status", s.publishingAuthed(s.scheduleStatus))
	mux.HandleFunc("DELETE /internal/terex/schedules/{id}", s.publishingAuthed(s.cancelSchedule))
	mux.HandleFunc("GET /internal/llm", s.internal(s.getLLM))
	mux.HandleFunc("PUT /internal/llm", s.internal(s.putLLM))
	mux.HandleFunc("GET /internal/llm/usage", s.internal(s.getLLMUsage))
	mux.HandleFunc("POST /internal/editor/claim", s.internal(s.gpuClaim))
	mux.HandleFunc("POST /internal/editor/heartbeat", s.internal(s.gpuHeartbeat))
	mux.HandleFunc("POST /internal/editor/jobs/{id}/progress", s.internal(s.gpuProgress))
	mux.HandleFunc("POST /internal/editor/jobs/{id}/complete", s.internal(s.gpuComplete))
	mux.HandleFunc("POST /internal/editor/jobs/{id}/fail", s.internal(s.gpuFail))
	return recoverPanics(mux)
}

// stripAPIPrefix serves the app both behind the ingress (which keeps the /api
// prefix) and directly. FastAPI did the same through root_path="/api".
func stripAPIPrefix(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if p := r.URL.Path; p == "/api" || strings.HasPrefix(p, "/api/") {
			r2 := new(http.Request)
			*r2 = *r
			u := *r.URL
			u.Path = strings.TrimPrefix(p, "/api")
			if u.Path == "" {
				u.Path = "/"
			}
			u.RawPath = ""
			r2.URL = &u
			r = r2
		}
		next.ServeHTTP(w, r)
	})
}

// traceable keeps secrets out of traces: media links, OAuth codes and e-mail tokens
// travel in URLs, so those requests are not traced at all.
func traceable(r *http.Request) bool {
	p := strings.TrimPrefix(r.URL.Path, "/api")
	switch {
	case p == "/health", p == "/metrics":
		return false
	case strings.HasPrefix(p, "/media/"),
		p == "/auth/verify-email",
		p == "/auth/tiktok/callback",
		p == "/auth/youtube/callback",
		p == "/auth/reset-password":
		return false
	}
	return true
}
