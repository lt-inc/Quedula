package publisher

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/lt-inc/naebalus/be/internal/ltid"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
)

func (p *Publisher) SetLtID(client *ltid.Client) { p.ltid = client }

func (p *Publisher) syncProductAccess(ctx context.Context) {
	if !p.ltid.Enabled() {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	users, err := p.store.PendingProductUsers(ctx)
	if err != nil {
		slog.Warn("could not load publishing access", "err", err)
		return
	}
	for _, user := range users {
		if ctx.Err() != nil {
			return
		}
		access, err := p.ltid.Access(ctx, user.Subject, false)
		if err == nil {
			err = p.store.PauseObsoleteSchedules(ctx, user.ID, access)
		}
		if err != nil {
			slog.Warn("could not synchronize publishing access", "user", user.ID, "err", err)
		}
	}
}

// checkDispatch runs at claim and again before the first non-replayable provider action.
func (p *Publisher) checkDispatch(ctx context.Context, sc *model.Schedule) (bool, error) {
	user, err := p.store.UserByID(ctx, sc.UserID)
	if errors.Is(err, store.ErrNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	pause := func(reason string) (bool, error) { return false, p.store.PauseSchedule(ctx, sc.ID, reason) }
	if !user.IsActive {
		return pause("User is deactivated")
	}
	if user.LtIDSubject == nil && !sc.ViaAPI {
		return true, nil
	}
	if user.LtIDSubject == nil || !p.ltid.Enabled() {
		return pause("ltID publishing access is unavailable")
	}
	access, err := p.ltid.Access(ctx, *user.LtIDSubject, false)
	if err != nil {
		msg := "ltID access is temporarily unavailable"
		return false, p.store.RequeueSchedule(ctx, sc.ID, sc.VideoID, &msg)
	}
	if !access.Allows(sc.ProductVersion) {
		return pause("Product access changed. Review this publication before resuming.")
	}
	if !sc.ViaAPI {
		return true, nil
	}
	if !access.Covers(time.Now()) || !access.Covers(sc.ScheduledAt) {
		return pause("Scheduled time is outside the assigned tariff period")
	}
	active, err := p.store.APIAccountAllowed(ctx, user.ID, sc.AccountID, access.AccountLimit)
	if err != nil {
		return false, err
	}
	if !active {
		return pause("Channel is no longer active for the publishing API")
	}
	reserved, err := p.store.APIPublicationMatchesPeriod(ctx, sc.ID, *access.PeriodID)
	if err != nil {
		return false, err
	}
	if !reserved {
		return pause("Review this publication to reserve a slot in the active tariff")
	}
	return true, nil
}
