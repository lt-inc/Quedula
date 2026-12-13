package editor

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/media"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/storage"
	"github.com/lt-inc/naebalus/be/internal/store"
)

const (
	// JobLease is how long a claimed stage may go without progress before it is requeued.
	JobLease      = 10 * time.Minute
	progressEvery = 1500 * time.Millisecond
)

// PreKey / GPUKey are the intermediate objects of a job.
func PreKey(userID, jobID uuid.UUID) string {
	return fmt.Sprintf("editor/%s/%s/pre.mp4", userID, jobID)
}
func GPUKey(userID, jobID uuid.UUID) string {
	return fmt.Sprintf("editor/%s/%s/gpu.mp4", userID, jobID)
}

// CleanupWork removes the intermediate objects of a job; missing objects are fine.
func CleanupWork(ctx context.Context, sto *storage.Storage, j *model.EditJob) {
	for _, k := range []string{PreKey(j.UserID, j.ID), GPUKey(j.UserID, j.ID)} {
		if err := sto.Delete(ctx, k); err != nil {
			slog.Debug("editor cleanup", "key", k, "err", err)
		}
	}
}

// Worker runs the CPU stages (pre, post) of edit jobs inside naeb-be.
type Worker struct {
	store       *store.Store
	storage     *storage.Storage
	luts        *LUTStore
	id          string
	concurrency int
}

func NewWorker(st *store.Store, sto *storage.Storage, luts *LUTStore, concurrency int) *Worker {
	host, _ := os.Hostname()
	return &Worker{store: st, storage: sto, luts: luts, id: "cpu-" + host, concurrency: max(1, concurrency)}
}

// Run blocks until ctx is cancelled.
func (w *Worker) Run(ctx context.Context) {
	slog.Info("editor worker started", "concurrency", w.concurrency)
	done := make(chan struct{})
	for i := 0; i < w.concurrency; i++ {
		go func(n int) {
			defer func() { done <- struct{}{} }()
			w.loop(ctx, fmt.Sprintf("%s-%d", w.id, n))
		}(i)
	}
	go w.reaper(ctx)
	for i := 0; i < w.concurrency; i++ {
		<-done
	}
	slog.Info("editor worker stopped")
}

func (w *Worker) reaper(ctx context.Context) {
	t := time.NewTicker(30 * time.Second)
	defer t.Stop()
	for {
		if rq, failed, err := w.store.RequeueStuckEditJobs(ctx); err != nil {
			if ctx.Err() == nil {
				slog.Error("editor requeue", "err", err)
			}
		} else if rq+failed > 0 {
			slog.Warn("editor jobs with expired lease", "requeued", rq, "failed", failed)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

func (w *Worker) loop(ctx context.Context, workerID string) {
	for ctx.Err() == nil {
		j, err := w.store.ClaimEditJob(ctx, []string{StagePre, StagePost}, workerID, JobLease)
		if err != nil {
			if !errors.Is(err, store.ErrNotFound) && ctx.Err() == nil {
				slog.Error("editor claim", "err", err)
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(2 * time.Second):
			}
			continue
		}
		w.runJob(ctx, workerID, j)
	}
}

func (w *Worker) runJob(ctx context.Context, workerID string, j *model.EditJob) {
	jobCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	log := slog.With("job", j.ID, "stage", j.Stage)
	log.Info("editor stage started")
	started := time.Now()

	err := w.process(jobCtx, cancel, workerID, j, log)
	switch {
	case err == nil:
		log.Info("editor stage done", "took", time.Since(started).Round(time.Millisecond).String())
	case ctx.Err() != nil:
		log.Warn("editor stage interrupted by shutdown; lease will expire and the stage restarts")
	case errors.Is(err, context.Canceled):
		log.Info("editor job cancelled by user")
	default:
		msg := err.Error()
		var ve ValidationError
		if !errors.As(err, &ve) {
			log.Error("editor stage failed", "err", err)
			msg = "Не удалось обработать видео"
			if len(err.Error()) < 300 {
				msg += ": " + err.Error()
			}
		}
		bg, c := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer c()
		if ferr := w.store.FailEditJob(bg, j.ID, workerID, msg); ferr != nil {
			log.Error("could not mark job failed", "err", ferr)
		}
		CleanupWork(bg, w.storage, j)
	}
}

func (w *Worker) process(ctx context.Context, cancel context.CancelFunc, workerID string, j *model.EditJob, log *slog.Logger) error {
	spec, err := Parse(j.Spec, IsLUT)
	if err != nil {
		return err
	}
	src, err := w.store.VideoByID(ctx, j.VideoID)
	if err != nil {
		return fmt.Errorf("source video is gone: %w", err)
	}

	var last time.Time
	report := func(p float64, msg string) {
		if time.Since(last) < progressEvery && p < 100 {
			return
		}
		last = time.Now()
		if err := w.store.TouchEditJob(ctx, j.ID, workerID, spec.OverallProgress(j.Stage, p), msg, JobLease); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				cancel() // job deleted/cancelled
			}
		}
	}

	dir, err := os.MkdirTemp("", "naeb-edit-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)

	inKey := src.MinioObjectKey
	if j.WorkKey != nil && *j.WorkKey != "" {
		inKey = *j.WorkKey
	}
	report(0, "Загружаю исходник…")
	in := filepath.Join(dir, "in.mp4")
	if err := w.storage.DownloadToFile(ctx, inKey, in); err != nil {
		return fmt.Errorf("download: %w", err)
	}
	probe, err := ProbeFile(ctx, in)
	if err != nil {
		return err
	}
	if probe.Duration > float64(spec.SourceLimit()) {
		return ValidationError(fmt.Sprintf("Видео длиннее %d минут", spec.SourceLimit()/60))
	}

	outDir := filepath.Join(dir, "out")
	if err := os.Mkdir(outDir, 0o755); err != nil {
		return err
	}
	out := filepath.Join(outDir, "out.mp4")
	switch j.Stage {
	case StagePre:
		if _, err := RenderPre(ctx, spec, in, out, probe, func(p float64) { report(p, "Монтаж: обрезка, кадрирование…") }); err != nil {
			return err
		}
	case StagePost:
		if err := w.luts.RenderPost(ctx, spec, in, out, probe, func(p float64) { report(p, "Цветокор и звук…") }); err != nil {
			return err
		}
	default:
		return fmt.Errorf("stage %q is not a CPU stage", j.Stage)
	}

	next := spec.NextStage(j.Stage)
	if next != "" {
		key := PreKey(j.UserID, j.ID)
		if _, err := w.storage.UploadFile(ctx, key, out, "video/mp4"); err != nil {
			return fmt.Errorf("upload: %w", err)
		}
		if err := w.store.AdvanceEditJob(ctx, j.ID, workerID, next, key, spec.OverallProgress(j.Stage, 100)); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return context.Canceled
			}
			return err
		}
		return nil
	}
	return w.finalize(ctx, workerID, j, src, out, log)
}

// finalize stores the result as a new library video and completes the job.
func (w *Worker) finalize(ctx context.Context, workerID string, j *model.EditJob, src *model.Video, out string, log *slog.Logger) error {
	info, err := os.Stat(out)
	if err != nil {
		return err
	}
	ext := path.Ext(src.Filename)
	filename := strings.TrimSuffix(path.Base(src.Filename), ext) + "_edited.mp4"
	id := uuid.New()
	key := fmt.Sprintf("videos/%s/%s/%s", j.UserID, uuid.New(), filename)
	if _, err := w.storage.UploadFile(ctx, key, out, "video/mp4"); err != nil {
		return fmt.Errorf("upload result: %w", err)
	}
	v := &model.Video{
		ID: id, UserID: j.UserID, Title: j.Title, Description: src.Description, Hashtags: src.Hashtags,
		Filename: filename, MinioObjectKey: key, FileSize: info.Size(),
	}
	if err := w.store.InsertVideo(ctx, v); err != nil {
		_ = w.storage.Delete(context.WithoutCancel(ctx), key)
		return err
	}
	if p, err := ProbeFile(ctx, out); err == nil {
		if sec, ok := media.ParseDuration(fmt.Sprint(p.Duration)); ok {
			_ = w.store.SetDurationIfNull(ctx, id, sec)
		}
	}
	if jpeg, err := media.Thumbnail(ctx, out); err == nil {
		tkey := "thumbnails/" + id.String() + ".jpg"
		if err := w.storage.UploadBytes(ctx, tkey, jpeg, "image/jpeg"); err == nil {
			_ = w.store.SetThumbnailIfNull(ctx, id, tkey)
		}
	} else {
		log.Warn("result thumbnail failed", "err", err)
	}
	if err := w.store.FinishEditJob(ctx, j.ID, workerID, id); err != nil {
		// Job was cancelled while rendering: drop the orphaned result.
		if errors.Is(err, store.ErrNotFound) {
			bg := context.WithoutCancel(ctx)
			_ = w.store.DeleteVideo(bg, id)
			_ = w.storage.Delete(bg, key)
			return context.Canceled
		}
		return err
	}
	CleanupWork(context.WithoutCancel(ctx), w.storage, j)
	log.Info("editor job done", "video", id)
	return nil
}
