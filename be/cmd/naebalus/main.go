// Command naebalus is the Quedula backend: HTTP API plus the publish scheduler.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/lt-inc/naebalus/be/internal/api"
	"github.com/lt-inc/naebalus/be/internal/config"
	"github.com/lt-inc/naebalus/be/internal/crypto"
	"github.com/lt-inc/naebalus/be/internal/editor"
	"github.com/lt-inc/naebalus/be/internal/llmctl"
	"github.com/lt-inc/naebalus/be/internal/ltid"
	"github.com/lt-inc/naebalus/be/internal/mail"
	"github.com/lt-inc/naebalus/be/internal/migrate"
	"github.com/lt-inc/naebalus/be/internal/obs"
	"github.com/lt-inc/naebalus/be/internal/publisher"
	"github.com/lt-inc/naebalus/be/internal/storage"
	"github.com/lt-inc/naebalus/be/internal/store"
	"github.com/lt-inc/naebalus/be/internal/tiktok"
	"github.com/lt-inc/naebalus/be/internal/youtube"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})))
	if err := run(); err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func run() error {
	// Timestamps scanned from PostgreSQL are rendered in UTC.
	time.Local = time.UTC

	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if cfg.InsecureJWTSecret() {
		slog.Warn("JWT_SECRET_KEY is not set: using the insecure default")
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	shutdownTracing, err := obs.SetupTracing(ctx, cfg.OTelServiceName, cfg.OTelEndpoint)
	if err != nil {
		slog.Warn("tracing disabled", "err", err)
	}
	defer func() {
		c, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = shutdownTracing(c)
	}()

	poolCfg, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		return err
	}
	poolCfg.MaxConns = 20
	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := pool.Ping(ctx); err != nil {
		return err
	}
	if err := migrate.Up(ctx, pool); err != nil {
		return err
	}

	box, err := crypto.New(cfg.EncryptionKey)
	if err != nil {
		return err
	}
	sto, err := storage.New(cfg.S3Endpoint, cfg.S3AccessKey, cfg.S3SecretKey, cfg.S3Bucket, cfg.S3Secure)
	if err != nil {
		return err
	}
	if err := sto.EnsureBucket(ctx); err != nil {
		// MinIO may come up after us; requests will fail until it does.
		slog.Warn("could not verify the S3 bucket", "err", err)
	}

	st := store.New(pool)
	tt := tiktok.NewClient(cfg.TikTokClientKey, cfg.TikTokClientSecret, cfg.TikTokRedirectURI)
	metrics := obs.NewMetrics()
	pub := publisher.New(publisher.Config{
		TokenRefreshBuffer:   time.Duration(cfg.TokenRefreshBufferSec) * time.Second,
		MediaPublicBaseURL:   cfg.MediaPublicBaseURL,
		MediaURLTTL:          time.Duration(cfg.MediaURLTTLHours) * time.Hour,
		StatusTimeout:        time.Duration(cfg.PublishStatusTimeoutHours) * time.Hour,
		ClaimLease:           time.Duration(cfg.PublishClaimLeaseSec) * time.Second,
		BatchSize:            cfg.PublishBatchSize,
		TikTokActiveCreators: cfg.TikTokActiveCreators,
	}, st, tt, box, sto)
	yt := youtube.NewClient(cfg.GoogleClientID, cfg.GoogleClientSecret, cfg.GoogleRedirectURI)
	if !yt.Enabled() {
		slog.Info("YouTube publishing disabled: GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET not set")
	}
	pub.SetYouTube(yt)
	pub.SetLtID(ltid.New(*cfg))
	pub.OnFinish = metrics.PublishFinished

	luts := editor.NewLUTStore(cfg.EditorLUTDir)
	edWorker := editor.NewWorker(st, sto, luts, cfg.EditorCPUConcurrency)

	srv := api.New(api.Deps{
		LUTs: luts, Planner: editor.NewPlanner(editor.PlannerConfig{
			OpenRouterKey: cfg.OpenRouterAPIKey,
			AnthropicKey:  cfg.AnthropicAPIKey,
			Defaults: llmctl.Settings{Provider: cfg.EditorLLMProvider, OpenRouterModel: cfg.OpenRouterModel,
				AnthropicModel: cfg.AnthropicModel, Effort: cfg.EditorLLMEffort},
			Load: func(ctx context.Context) (*llmctl.Settings, error) { return st.LLMSettings(ctx, llmctl.ScopeQuedula) },
		}),
		Config: cfg, Store: st, Box: box, Storage: sto, TikTok: tt, YouTube: yt, Metrics: metrics, Pub: pub,
		Mailer: mail.New(mail.Config{
			Host: cfg.SMTPHost, Port: cfg.SMTPPort, Username: cfg.SMTPUsername,
			Password: cfg.SMTPPassword, From: cfg.SMTPFromEmail, StartTLS: cfg.SMTPUseTLS,
		}),
		Background: context.WithoutCancel(ctx),
	})

	httpSrv := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
		// No Read/WriteTimeout: uploads and video streaming can legitimately take long.
	}

	var internalSrv *http.Server
	if cfg.EditorInternalAddr != "" {
		internalSrv = &http.Server{
			Addr:              cfg.EditorInternalAddr,
			Handler:           srv.InternalHandler(),
			ReadHeaderTimeout: 10 * time.Second,
		}
	}

	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		pub.RunWorker(ctx, time.Duration(cfg.SchedulerIntervalSec)*time.Second)
	}()

	wg.Add(1)
	go func() {
		defer wg.Done()
		edWorker.Run(ctx)
	}()

	wg.Add(1)
	go func() {
		defer wg.Done()
		srv.RunFlows(ctx)
	}()
	wg.Add(1)
	go func() {
		defer wg.Done()
		srv.RunBot(ctx)
	}()
	wg.Add(1)
	go func() {
		defer wg.Done()
		srv.RunAutomation(ctx)
	}()
	serveErr := make(chan error, 2)
	if internalSrv != nil {
		go func() {
			slog.Info("editor internal API started (cluster only)", "addr", cfg.EditorInternalAddr)
			if err := internalSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				serveErr <- err
			}
		}()
	}
	go func() {
		slog.Info("naebalus API started", "addr", cfg.HTTPAddr)
		if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serveErr <- err
		}
	}()

	select {
	case err := <-serveErr:
		stop()
		wg.Wait()
		return err
	case <-ctx.Done():
	}

	slog.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	if err := httpSrv.Shutdown(shutdownCtx); err != nil {
		slog.Warn("HTTP shutdown", "err", err)
	}
	if internalSrv != nil {
		_ = internalSrv.Shutdown(shutdownCtx)
	}
	wg.Wait()
	slog.Info("naebalus API stopped")
	return nil
}
