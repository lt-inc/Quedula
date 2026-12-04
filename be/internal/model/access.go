package model

import (
	"time"

	"github.com/google/uuid"
)

type ProductAccess struct {
	Blocked           bool       `json:"blocked"`
	CredentialVersion uint64     `json:"credential_version"`
	PeriodID          *uuid.UUID `json:"period_id"`
	StartsAt          *time.Time `json:"starts_at"`
	EndsAt            *time.Time `json:"ends_at"`
	PublicationLimit  int        `json:"publication_limit"`
	AccountLimit      int        `json:"account_limit"`
}

func (a ProductAccess) Covers(t time.Time) bool {
	return a.PeriodID != nil && a.StartsAt != nil && a.EndsAt != nil &&
		!t.Before(*a.StartsAt) && t.Before(*a.EndsAt)
}

func (a ProductAccess) Allows(version uint64) bool {
	return !a.Blocked && a.CredentialVersion == version
}
