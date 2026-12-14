package api

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/editor"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
)

func (s *Server) requirePaidAI(ctx context.Context, u *model.User) error {
	access, err := s.productAccess(ctx, u)
	if err != nil {
		return err
	}
	if access.Blocked || !access.PaidPlan || access.Free || !access.Covers(time.Now()) {
		return httpErr(http.StatusForbidden, "AI requires an active paid Quedula plan")
	}
	return nil
}

func (s *Server) findClips(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var body struct {
		VideoID   uuid.UUID `json:"video_id"`
		Length    int
		Subtitles string
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	if body.Length != 15 && body.Length != 30 && body.Length != 60 {
		return unprocessable("Select 15, 30 or 60 seconds")
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	src, err := s.ownedVideo(ctx, body.VideoID, u)
	if err != nil {
		return err
	}
	if src.DurationSec != nil && *src.DurationSec > editor.MaxClipSource {
		return unprocessable("Video exceeds 60 minutes")
	}
	if body.Subtitles != "" {
		if err := s.requirePaidAI(ctx, u); err != nil {
			return err
		}
		if !s.planner.ClipsEnabled() {
			return httpErr(503, "Subtitle analysis is unavailable")
		}
		if len(body.Subtitles) > 48000 || !strings.Contains(body.Subtitles, "-->") || src.DurationSec == nil || *src.DurationSec < 1 {
			return unprocessable("Use timed SRT or VTT subtitles up to 48 KB for a video with known duration")
		}
	}
	select {
	case s.clipSem <- struct{}{}:
		defer func() { <-s.clipSem }()
	default:
		return httpErr(429, "Clip analysis is busy. Please retry shortly.")
	}
	if body.Subtitles != "" {
		duration := *src.DurationSec
		moments, usage, err := s.planner.SubtitleMoments(ctx, body.Subtitles, min(duration, body.Length), duration)
		if usage.Model != "" {
			rec := store.PlanUsage{Provider: usage.Provider, Model: usage.Model, PromptTokens: usage.PromptTokens, CompletionTokens: usage.CompletionTokens, CostUSD: usage.CostUSD, OK: err == nil}
			if e := s.store.InsertPlanUsage(context.WithoutCancel(ctx), u.ID, &src.ID, rec); e != nil {
				slog.Warn("Could not record clip usage", "video", src.ID)
			}
		}
		if err != nil {
			return httpErr(502, "Subtitle analysis failed. Try local analysis.")
		}
		writeJSON(w, 200, moments)
		return nil
	}
	dir, err := os.MkdirTemp("", "quedula-clips-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "source")
	if err := s.storage.DownloadToFile(ctx, src.MinioObjectKey, path); err != nil {
		return err
	}
	probe, err := editor.ProbeFile(ctx, path)
	if err != nil {
		return unprocessable("Could not read video")
	}
	moments, err := editor.FindMoments(ctx, path, probe, body.Length)
	if err != nil {
		return unprocessable("Could not analyze video within 90 seconds. Try a shorter source.")
	}
	writeJSON(w, 200, moments)
	return nil
}
