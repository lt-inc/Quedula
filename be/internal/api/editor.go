package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/editor"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
)

const (
	maxActiveEditJobs = 5
	maxPreviewFrame   = 2 << 20
	maxPlanPrompt     = 1000
	gpuOnlineWindow   = 45 * time.Second
)

type jobOut struct {
	ID            uuid.UUID       `json:"id"`
	VideoID       uuid.UUID       `json:"video_id"`
	OutputVideoID *uuid.UUID      `json:"output_video_id"`
	Title         string          `json:"title"`
	Spec          json.RawMessage `json:"spec"`
	Stage         string          `json:"stage"`
	Status        string          `json:"status"`
	Progress      int             `json:"progress"`
	Message       *string         `json:"message"`
	Error         *string         `json:"error"`
	CostUSD       float64         `json:"cost_usd"` // OpenRouter spend of the planner calls behind this job
	CreatedAt     time.Time       `json:"created_at"`
	FinishedAt    *time.Time      `json:"finished_at"`
}

func toJobOut(j *model.EditJob) jobOut {
	return jobOut{ID: j.ID, VideoID: j.VideoID, OutputVideoID: j.OutputVideoID, Title: j.Title, Spec: j.Spec,
		Stage: j.Stage, Status: j.Status, Progress: j.Progress, Message: j.Message, Error: j.Error,
		CreatedAt: j.CreatedAt, FinishedAt: j.FinishedAt}
}

func asHTTP(err error) error {
	var ve editor.ValidationError
	if errors.As(err, &ve) {
		return unprocessable(ve.Error())
	}
	return err
}

// gpuEnabled reports whether the internal listener for the GPU worker is configured.
func (s *Server) gpuEnabled() bool { return s.cfg.EditorInternalAddr != "" }

func (s *Server) gpuOnline() bool {
	if !s.gpuEnabled() {
		return false
	}
	seen := s.gpuSeen.Load()
	return seen != 0 && time.Since(time.Unix(0, seen)) < gpuOnlineWindow
}

func (s *Server) editorCapabilities(w http.ResponseWriter, r *http.Request, u *model.User) error {
	paid := s.requirePaidAI(r.Context(), u) == nil
	writeJSON(w, http.StatusOK, map[string]any{
		"clip_ai":         paid && s.planner.ClipsEnabled(),
		"gpu_online":      s.gpuOnline(),
		"gpu_caps":        s.supportedAI(),
		"planner_enabled": paid && s.planner.Enabled(r.Context()),
		"luts":            editor.ListLUTs(),
		"presets":         editor.Presets(),
		"limits":          map[string]int{"max_duration_sec": editor.MaxDurationSec},
	})
	return nil
}

// editorPreview grades one JPEG frame (colour block only) so sliders give instant feedback.
func (s *Server) editorPreview(w http.ResponseWriter, r *http.Request, u *model.User) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxPreviewFrame+(256<<10))
	if err := r.ParseMultipartForm(maxPreviewFrame); err != nil {
		return unprocessable("Invalid multipart form")
	}
	defer r.MultipartForm.RemoveAll() //nolint:errcheck
	file, _, err := r.FormFile("frame")
	if err != nil {
		return unprocessable("frame is required")
	}
	defer file.Close()
	frame, err := io.ReadAll(io.LimitReader(file, maxPreviewFrame+1))
	if err != nil || len(frame) == 0 || len(frame) > maxPreviewFrame {
		return unprocessable("frame must be a JPEG up to 2 MB")
	}
	var in struct {
		Color  *editor.Color  `json:"color"`
		Custom *editor.Custom `json:"custom"`
	}
	if err := json.Unmarshal([]byte(r.FormValue("spec")), &in); err != nil {
		return unprocessable("spec must be JSON")
	}
	out := frame
	if in.Custom != nil {
		in.Custom.VF = strings.TrimSpace(in.Custom.VF)
		if in.Custom.VF == "" {
			in.Custom = nil
		} else if err := editor.ValidateGraph(in.Custom.VF); err != nil {
			return asHTTP(err)
		}
	}
	if in.Color != nil || in.Custom != nil {
		if in.Color != nil {
			if err := in.Color.Normalize(editor.IsLUT); err != nil {
				return asHTTP(err)
			}
		}
		select {
		case s.previewSem <- struct{}{}:
			defer func() { <-s.previewSem }()
		case <-r.Context().Done():
			return r.Context().Err()
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		if out, err = s.luts.RenderPreview(ctx, &editor.Spec{Color: in.Color, Custom: in.Custom}, frame); err != nil {
			slog.Warn("editor preview failed", "err", err)
			return httpErr(http.StatusUnprocessableEntity, "Could not render the preview frame")
		}
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(out)
	return nil
}

func (s *Server) editorPlan(w http.ResponseWriter, r *http.Request, u *model.User) error {
	if err := s.requirePaidAI(r.Context(), u); err != nil {
		return err
	}
	if !s.planner.Enabled(r.Context()) {
		return httpErr(http.StatusServiceUnavailable, "The AI planner is not configured")
	}
	var body struct {
		Prompt  string          `json:"prompt"`
		Current json.RawMessage `json:"current"`
		VideoID *uuid.UUID      `json:"video_id"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	prompt := strings.TrimSpace(body.Prompt)
	if prompt == "" {
		return unprocessable("prompt is required")
	}
	if utf8.RuneCountInString(prompt) > maxPlanPrompt {
		return tooLong("prompt", maxPlanPrompt)
	}
	var current *editor.Spec
	if len(body.Current) > 0 {
		if c, err := editor.Parse(body.Current, editor.IsLUT); err == nil {
			current = c
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 70*time.Second)
	defer cancel()
	var videoID *uuid.UUID
	if body.VideoID != nil {
		if _, verr := s.ownedVideo(r.Context(), *body.VideoID, u); verr == nil {
			videoID = body.VideoID
		}
	}
	var examples []editor.Look
	if saved, lerr := s.store.LooksByUser(r.Context(), u.ID, 10); lerr == nil {
		for _, l := range saved {
			o := toLookOut(l)
			examples = append(examples, editor.Look{Name: o.Name, Description: o.Description, Color: o.Color, Custom: o.Custom})
		}
	}
	spec, explanation, usage, err := s.planner.Plan(ctx, prompt, current, examples)
	// The money is spent even when the plan is rejected, so record it either way.
	if usage.CostUSD > 0 || usage.PromptTokens > 0 {
		rec := store.PlanUsage{Provider: usage.Provider, Model: usage.Model, PromptTokens: usage.PromptTokens,
			CompletionTokens: usage.CompletionTokens, CostUSD: usage.CostUSD, OK: err == nil}
		if rerr := s.store.InsertPlanUsage(context.WithoutCancel(r.Context()), u.ID, videoID, rec); rerr != nil {
			slog.Warn("could not record planner usage", "err", rerr)
		}
	}
	if err != nil {
		var ve editor.ValidationError
		if errors.As(err, &ve) {
			return unprocessable("The planner produced an invalid edit: " + ve.Error())
		}
		slog.Warn("editor plan failed", "err", err)
		// 424, not 502: the ingress replaces 5xx bodies, which hid the reason from the UI.
		return httpErr(http.StatusFailedDependency, "The AI planner is unavailable, try again")
	}
	pending := usage.CostUSD
	if videoID != nil {
		if c, perr := s.store.PendingPlanCost(r.Context(), u.ID, *videoID); perr == nil {
			pending = c
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"spec": spec, "explanation": explanation,
		"cost_usd":         usage.CostUSD, // this request
		"pending_cost_usd": pending,       // all planner calls for this video not yet in a job
	})
	return nil
}

func (s *Server) createEditJob(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var body struct {
		VideoID uuid.UUID       `json:"video_id"`
		Spec    json.RawMessage `json:"spec"`
		Title   string          `json:"title"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	ctx := r.Context()
	src, err := s.ownedVideo(ctx, body.VideoID, u)
	if err != nil {
		return err
	}
	spec, err := editor.Parse(body.Spec, editor.IsLUT)
	if err != nil {
		return asHTTP(err)
	}
	if src.DurationSec != nil && *src.DurationSec > spec.SourceLimit() {
		return unprocessable("Video exceeds source duration limit")
	}
	if spec.Custom != nil {
		tctx, tcancel := context.WithTimeout(ctx, 25*time.Second)
		err := editor.TrialRun(tctx, spec.Custom.VF)
		tcancel()
		if err != nil {
			return asHTTP(err)
		}
	}
	if spec.AI != nil && spec.AI.RemoveBG != nil && spec.AI.RemoveBG.Background.Kind == "video" {
		bgID, _ := uuid.Parse(spec.AI.RemoveBG.Background.VideoID) // validated by Normalize
		bg, err := s.ownedVideo(ctx, bgID, u)
		if err != nil {
			return err
		}
		if bg.DurationSec != nil && *bg.DurationSec > editor.MaxDurationSec {
			return unprocessable("The background video is longer than the editor limit")
		}
	}
	if spec.HasAI() && !s.gpuEnabled() {
		return unprocessable("AI effects are not available: the GPU worker is not configured")
	}
	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = src.Title + " (edited)"
		if utf8.RuneCountInString(title) > maxTitleLen {
			title = string([]rune(title)[:maxTitleLen])
		}
	} else if utf8.RuneCountInString(title) > maxTitleLen {
		return tooLong("title", maxTitleLen)
	}
	if n, err := s.store.CountActiveEditJobs(ctx, u.ID); err != nil {
		return err
	} else if n >= maxActiveEditJobs {
		return httpErr(http.StatusTooManyRequests, "Too many edits in progress, wait for one to finish")
	}
	specJSON, err := json.Marshal(spec)
	if err != nil {
		return err
	}
	j := &model.EditJob{UserID: u.ID, VideoID: src.ID, Title: title, Spec: specJSON, Stage: spec.Stages()[0]}
	if err := s.store.InsertEditJob(ctx, j); err != nil {
		return err
	}
	if err := s.store.AttachPlanUsage(ctx, u.ID, src.ID, j.ID); err != nil {
		slog.Warn("could not attach planner usage to the job", "job", j.ID, "err", err)
	}
	out := toJobOut(j)
	if costs, err := s.store.JobCosts(ctx, []uuid.UUID{j.ID}); err == nil {
		out.CostUSD = costs[j.ID]
	}
	slog.Info("edit job created", "job", j.ID, "video", src.ID, "stages", spec.Stages(), "cost_usd", out.CostUSD)
	writeJSON(w, http.StatusCreated, out)
	return nil
}

func (s *Server) listEditJobs(w http.ResponseWriter, r *http.Request, u *model.User) error {
	jobs, err := s.store.EditJobsByUser(r.Context(), u.ID, 50)
	if err != nil {
		return err
	}
	ids := make([]uuid.UUID, len(jobs))
	for i, j := range jobs {
		ids[i] = j.ID
	}
	costs, err := s.store.JobCosts(r.Context(), ids)
	if err != nil {
		return err
	}
	out := make([]jobOut, 0, len(jobs))
	for _, j := range jobs {
		o := toJobOut(j)
		o.CostUSD = costs[j.ID]
		out = append(out, o)
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) ownedEditJob(ctx context.Context, id uuid.UUID, u *model.User) (*model.EditJob, error) {
	j, err := s.store.EditJobByID(ctx, id)
	if err != nil {
		return nil, notFoundOr(err, http.StatusNotFound, "Job not found")
	}
	if j.UserID != u.ID {
		return nil, httpErr(http.StatusForbidden, "Forbidden")
	}
	return j, nil
}

func (s *Server) getEditJob(w http.ResponseWriter, r *http.Request, u *model.User) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	j, err := s.ownedEditJob(r.Context(), id, u)
	if err != nil {
		return err
	}
	o := toJobOut(j)
	if costs, err := s.store.JobCosts(r.Context(), []uuid.UUID{j.ID}); err == nil {
		o.CostUSD = costs[j.ID]
	}
	writeJSON(w, http.StatusOK, o)
	return nil
}

// deleteEditJob cancels a running job and removes the record; a finished result stays in the library.
func (s *Server) deleteEditJob(w http.ResponseWriter, r *http.Request, u *model.User) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	j, err := s.ownedEditJob(r.Context(), id, u)
	if err != nil {
		return err
	}
	if err := s.store.DeleteEditJob(r.Context(), j.ID); err != nil {
		return err
	}
	editor.CleanupWork(context.WithoutCancel(r.Context()), s.storage, j)
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// ---- internal API for the GPU worker (EDITOR.md) ----

// internal wraps the GPU-worker handlers. They are served only by InternalHandler, on a
// cluster-internal port that the ingress never routes to, so no further auth is needed.
func (s *Server) internal(fn handlerFunc) http.HandlerFunc { return s.h(fn) }

// supportedAI lists the AI operations the worker can run (empty when it is offline).
func (s *Server) supportedAI() []string {
	out := []string{}
	if !s.gpuOnline() {
		return out
	}
	s.gpuCapsMu.RLock()
	defer s.gpuCapsMu.RUnlock()
	return append(out, s.gpuCaps...)
}

func (s *Server) touchGPU() { s.gpuSeen.Store(time.Now().UnixNano()) }

func (s *Server) gpuHeartbeat(w http.ResponseWriter, r *http.Request) error {
	s.touchGPU()
	w.WriteHeader(http.StatusNoContent)
	return nil
}

var gpuCaps = map[string]string{"remove_bg": "remove_bg", "glow": "glow", "relight": "relight", "captions": "captions"}

func requiredCaps(ai *editor.AI) []string {
	var out []string
	if ai.RemoveBG != nil {
		out = append(out, "remove_bg")
	}
	if ai.Glow != nil {
		out = append(out, "glow")
	}
	if ai.Relight != nil {
		out = append(out, "relight")
	}
	if ai.Captions != nil {
		out = append(out, "captions")
	}
	return out
}

func (s *Server) gpuClaim(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		WorkerID string   `json:"worker_id"`
		Caps     []string `json:"caps"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	if body.WorkerID == "" {
		return unprocessable("worker_id is required")
	}
	s.touchGPU()
	known := []string{}
	for _, c := range body.Caps {
		if gpuCaps[c] != "" {
			known = append(known, c)
		}
	}
	s.gpuCapsMu.Lock()
	s.gpuCaps = known
	s.gpuCapsMu.Unlock()
	ctx := r.Context()
	j, err := s.store.ClaimEditJob(ctx, []string{editor.StageGPU}, body.WorkerID, editor.JobLease)
	if errors.Is(err, store.ErrNotFound) {
		w.WriteHeader(http.StatusNoContent)
		return nil
	}
	if err != nil {
		return err
	}
	fail := func(msg string) error {
		_ = s.store.FailEditJob(ctx, j.ID, body.WorkerID, msg)
		editor.CleanupWork(ctx, s.storage, j)
		w.WriteHeader(http.StatusNoContent)
		return nil
	}
	spec, err := editor.Parse(j.Spec, editor.IsLUT)
	if err != nil || spec.AI == nil {
		return fail("Некорректное задание")
	}
	ai := *spec.AI
	if rb := ai.RemoveBG; rb != nil && rb.Background.Kind == "video" {
		// The worker gets the object key of the background video, never the user's video id.
		bgID, _ := uuid.Parse(rb.Background.VideoID)
		bg, berr := s.store.VideoByID(ctx, bgID)
		if berr != nil || bg.UserID != j.UserID {
			return fail("Фоновое видео удалено")
		}
		copyRB := *rb
		copyRB.Background.Key = bg.MinioObjectKey
		copyRB.Background.VideoID = ""
		ai.RemoveBG = &copyRB
	}
	have := map[string]bool{}
	for _, c := range body.Caps {
		have[gpuCaps[c]] = true
	}
	for _, c := range requiredCaps(spec.AI) {
		if !have[c] {
			return fail("GPU-воркер не поддерживает операцию: " + c)
		}
	}
	src, err := s.store.VideoByID(ctx, j.VideoID)
	if err != nil {
		return fail("Исходное видео удалено")
	}
	inKey := src.MinioObjectKey
	if j.WorkKey != nil && *j.WorkKey != "" {
		inKey = *j.WorkKey
	}
	dur := 0
	if src.DurationSec != nil {
		dur = *src.DurationSec
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id": j.ID, "input_key": inKey, "output_key": editor.GPUKey(j.UserID, j.ID),
		"ai": &ai, "duration_sec": dur,
	})
	return nil
}

// gpuJob loads a running gpu-stage job. Missing/cancelled/other-stage jobs are a 409 so the
// worker abandons them.
func (s *Server) gpuJob(r *http.Request) (*model.EditJob, string, error) {
	id, err := pathUUID(r, "id")
	if err != nil {
		return nil, "", err
	}
	j, err := s.store.EditJobByID(r.Context(), id)
	if err != nil || j.Status != "running" || j.Stage != editor.StageGPU || j.WorkerID == nil {
		return nil, "", httpErr(http.StatusConflict, "Job is not running")
	}
	s.touchGPU()
	return j, *j.WorkerID, nil
}

func conflictOr(err error) error {
	if errors.Is(err, store.ErrNotFound) {
		return httpErr(http.StatusConflict, "Job is not running")
	}
	return err
}

func (s *Server) gpuProgress(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		Progress float64 `json:"progress"`
		Message  string  `json:"message"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	j, worker, err := s.gpuJob(r)
	if err != nil {
		return err
	}
	spec, err := editor.Parse(j.Spec, editor.IsLUT)
	if err != nil {
		return err
	}
	msg := body.Message
	if utf8.RuneCountInString(msg) > 200 {
		msg = string([]rune(msg)[:200])
	}
	if err := s.store.TouchEditJob(r.Context(), j.ID, worker, spec.OverallProgress(editor.StageGPU, body.Progress), msg, editor.JobLease); err != nil {
		return conflictOr(err)
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Server) gpuComplete(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		OutputKey string `json:"output_key"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	j, worker, err := s.gpuJob(r)
	if err != nil {
		return err
	}
	if body.OutputKey != editor.GPUKey(j.UserID, j.ID) {
		return unprocessable("output_key does not match the job")
	}
	if _, _, serr := s.storage.Stat(r.Context(), body.OutputKey); serr != nil {
		return unprocessable("output object does not exist")
	}
	spec, err := editor.Parse(j.Spec, editor.IsLUT)
	if err != nil {
		return err
	}
	next := spec.NextStage(editor.StageGPU)
	if next == "" {
		next = editor.StagePost
	}
	if err := s.store.AdvanceEditJob(r.Context(), j.ID, worker, next, body.OutputKey, spec.OverallProgress(editor.StageGPU, 100)); err != nil {
		return conflictOr(err)
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Server) gpuFail(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		Error string `json:"error"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	j, worker, err := s.gpuJob(r)
	if err != nil {
		return err
	}
	msg := strings.TrimSpace(body.Error)
	if msg == "" {
		msg = "GPU-обработка завершилась ошибкой"
	}
	if err := s.store.FailEditJob(r.Context(), j.ID, worker, msg); err != nil {
		return err
	}
	editor.CleanupWork(context.WithoutCancel(r.Context()), s.storage, j)
	w.WriteHeader(http.StatusNoContent)
	return nil
}
