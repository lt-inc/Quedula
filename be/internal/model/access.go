package model

import (
	"time"

	"github.com/google/uuid"
)

type ProductAccess struct {
	Unlimited         bool       `json:"unlimited,omitempty"`
	APIDisabled       bool       `json:"api_disabled"`
	APIDailyLimit     int64      `json:"api_daily_limit"`
	TelegramBonus     int        `json:"telegram_bonus"`
	PaidPlan          bool       `json:"paid_plan"`
	Free              bool       `json:"free"`
	Blocked           bool       `json:"blocked"`
	CredentialVersion uint64     `json:"credential_version"`
	PeriodID          *uuid.UUID `json:"period_id"`
	StartsAt          *time.Time `json:"starts_at"`
	EndsAt            *time.Time `json:"ends_at"`
	PublicationLimit  int        `json:"publication_limit"`
	AccountLimit      int        `json:"account_limit"`
}

// Resolve the same per-subject UTC period for key issuance, reservation and dispatch.
func (a ProductAccess) WithFreeTier(subject uuid.UUID, now time.Time) ProductAccess {
	a.Free = false
	if a.Blocked || a.Covers(now) {
		return a
	}
	now = now.UTC()
	start := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	end := start.AddDate(0, 1, 0)
	if a.StartsAt != nil && a.StartsAt.After(now) && a.StartsAt.Before(end) {
		end = *a.StartsAt
	}
	period := uuid.NewSHA1(subject, []byte("quedula/free/"+start.Format("2006-01")))
	a.PaidPlan = false
	a.Free, a.PeriodID, a.StartsAt, a.EndsAt = true, &period, &start, &end
	a.PublicationLimit, a.AccountLimit = 120, 3
	return a
}

func (a ProductAccess) Covers(t time.Time) bool {
	return a.PeriodID != nil && a.StartsAt != nil && a.EndsAt != nil &&
		!t.Before(*a.StartsAt) && t.Before(*a.EndsAt)
}

func (a ProductAccess) Allows(version uint64) bool {
	return !a.Blocked && a.CredentialVersion == version
}
