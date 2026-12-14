package model

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestFreePublishingPeriod(t *testing.T) {
	now := time.Date(2026, 12, 31, 23, 59, 59, 0, time.UTC)
	id := uuid.New()
	base := ProductAccess{CredentialVersion: 7}
	free := base.WithFreeTier(id, now)
	if !free.Free || !free.Allows(7) || free.Allows(6) || !free.Covers(now) || free.Covers(now.Add(time.Second)) || free.PublicationLimit != 120 || free.AccountLimit != 3 {
		t.Fatal(free)
	}
	if *free.PeriodID != *base.WithFreeTier(id, now.Add(-time.Hour)).PeriodID ||
		*free.PeriodID == *base.WithFreeTier(id, now.Add(time.Second)).PeriodID ||
		*free.PeriodID == *base.WithFreeTier(uuid.New(), now).PeriodID {
		t.Fatal("incorrect quota isolation")
	}
	paid := free
	paid.Free = false
	paid.AccountLimit = 10
	if paid.WithFreeTier(id, now) != paid {
		t.Fatal("active entitlement replaced")
	}
	base.Blocked = true
	if base.WithFreeTier(id, now).Free {
		t.Fatal("blocked account received access")
	}
}
