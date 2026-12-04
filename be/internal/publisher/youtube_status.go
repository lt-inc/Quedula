package publisher

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
	"github.com/lt-inc/naebalus/be/internal/youtube"
)

func (p *Publisher) pollYouTube(ctx context.Context, sc *model.Schedule) error {
	if StatusTimedOut(sc, time.Now(), p.cfg.StatusTimeout) {
		p.finish(sc, nil, model.StatusUnconfirmed, UnconfirmedYouTube)
		return nil
	}
	account, err := p.store.AccountByID(ctx, sc.AccountID)
	if errors.Is(err, store.ErrNotFound) {
		p.finish(sc, nil, model.StatusUnconfirmed, UnconfirmedYouTube)
		return nil
	}
	if err != nil {
		return err
	}
	token, err := p.ValidYouTubeToken(ctx, account)
	if err != nil {
		return err
	}
	run := &ytRun{p: p, account: account, token: token}
	var status *youtube.VideoStatus
	if err := run.call(ctx, func(token string) error {
		var err error
		status, err = p.yt.LookupVideoStatus(ctx, token, *sc.YouTubeVideoID)
		return err
	}); err != nil {
		return err
	}
	if status == nil {
		return nil
	}
	if status.Privacy != "" {
		sc.YouTubePrivacyActual = &status.Privacy
	}
	switch status.Upload {
	case "processed":
		p.finish(sc, nil, model.StatusPublished, "")
	case "failed", "rejected":
		reason := status.Failure
		if status.Rejection != "" {
			reason = status.Rejection
		}
		p.finish(sc, nil, model.StatusFailed, "YouTube processing "+status.Upload+": "+reason)
	case "deleted":
		p.finish(sc, nil, model.StatusUnconfirmed, UnconfirmedYouTube)
	default:
		slog.Debug("YouTube still processing", "schedule", sc.ID)
	}
	return nil
}
