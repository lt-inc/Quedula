package publisher

import (
	"context"
	"log/slog"
	"time"

	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
)

// perScheduleTimeout bounds one publish/poll step (it includes probing a large video).
const perScheduleTimeout = 10 * time.Minute

// uploadStepTimeout bounds one claimed schedule, including a long YouTube upload.
const uploadStepTimeout = 6 * time.Hour

// RunWorker is the background loop: recover stuck jobs, publish due schedules, poll
// TikTok status. It returns when ctx is cancelled, after finishing the current step.
func (p *Publisher) RunWorker(ctx context.Context, interval time.Duration) {
	slog.Info("scheduler started", "interval", interval.String())
	for {
		if err := p.Tick(ctx); err != nil && ctx.Err() == nil {
			slog.Error("scheduler error", "err", err)
		}
		select {
		case <-ctx.Done():
			slog.Info("scheduler stopped")
			return
		case <-time.After(interval):
		}
	}
}

// Tick runs one scheduler iteration.
func (p *Publisher) Tick(ctx context.Context) error {
	p.syncProductAccess(ctx)
	if _, unconfirmed, err := p.store.RecoverStuck(ctx, UnconfirmedLostResponse, UnconfirmedYouTube, func(s store.StuckSchedule) string {
		return RecoveryAction(&model.Schedule{InitSentAt: s.InitSentAt, YouTubeVideoID: s.YouTubeVideoID})
	}); err != nil {
		return err
	} else if len(unconfirmed) > 0 {
		slog.Warn("init outcome unknown after restart, marked unconfirmed", "schedules", unconfirmed)
		for range unconfirmed {
			if p.OnFinish != nil {
				p.OnFinish("unconfirmed")
			}
		}
	}

	claimed, err := p.store.ClaimDue(ctx, time.Now(), p.cfg.BatchSize, p.cfg.ClaimLease)
	if err != nil {
		return err
	}
	polling, err := p.store.InFlight(ctx)
	if err != nil {
		return err
	}

	if len(claimed) > 0 {
		slog.Info("scheduler: publishing", "count", len(claimed))
	}
	for _, id := range claimed {
		// Each step runs to completion even if shutdown starts: cancelling an init
		// request mid-flight would leave the outcome unknown.
		stepCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), uploadStepTimeout)
		if err := p.StartPublish(stepCtx, id); err != nil {
			// The lease stays set; RecoverStuck decides after it expires.
			slog.Error("start_publish failed", "schedule", id, "err", err)
		}
		cancel()
	}
	for _, id := range polling {
		if ctx.Err() != nil {
			return nil
		}
		stepCtx, cancel := context.WithTimeout(ctx, perScheduleTimeout)
		if err := p.PollPublish(stepCtx, id); err != nil {
			slog.Error("poll_publish failed", "schedule", id, "err", err)
		}
		cancel()
	}
	return nil
}
