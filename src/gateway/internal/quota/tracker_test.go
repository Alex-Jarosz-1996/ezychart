package quota

import (
	"context"
	"strings"
	"testing"
	"time"
)

// --- Real quota ---

func TestQuotaKey(t *testing.T) {
	key := Key("fmp", 24*time.Hour)
	if !strings.HasPrefix(key, "quota:fmp:") {
		t.Errorf("unexpected daily key: %q", key)
	}

	minuteKey := Key("massive", time.Minute)
	dailyKey := Key("fmp", 24*time.Hour)
	if len(minuteKey) <= len(dailyKey) {
		t.Errorf("minute key should be longer than daily key: %q vs %q", minuteKey, dailyKey)
	}
}

func TestIncrAndCheckQuota(t *testing.T) {
	s, _ := newTestTracker(t)
	ctx := context.Background()

	count, err := s.Used(ctx, "fmp", 24*time.Hour)
	if err != nil || count != 0 {
		t.Fatalf("expected 0, got %d err=%v", count, err)
	}

	for i := int64(1); i <= 3; i++ {
		n, err := s.IncrQuota(ctx, "fmp", 24*time.Hour)
		if err != nil {
			t.Fatal(err)
		}
		if n != i {
			t.Errorf("IncrQuota returned %d, want %d", n, i)
		}
	}

	count, err = s.Used(ctx, "fmp", 24*time.Hour)
	if err != nil || count != 3 {
		t.Fatalf("expected 3, got %d err=%v", count, err)
	}
}

func TestQuotaWindowExpiry(t *testing.T) {
	s, mr := newTestTracker(t)
	ctx := context.Background()

	if _, err := s.IncrQuota(ctx, "massive", time.Minute); err != nil {
		t.Fatal(err)
	}

	mr.FastForward(2 * time.Minute)

	count, err := s.Used(ctx, "massive", time.Minute)
	if err != nil || count != 0 {
		t.Errorf("expected 0 after window expiry, got %d err=%v", count, err)
	}
}

// --- Front door quota ---

func TestFrontDoorQuotaKey(t *testing.T) {
	// Front door key must use a different prefix from the real quota key.
	fdKey := FrontDoorKey("fmp", 24*time.Hour)
	realKey := Key("fmp", 24*time.Hour)

	if !strings.HasPrefix(fdKey, "quotafd:fmp:") {
		t.Errorf("unexpected front door key: %q", fdKey)
	}
	if fdKey == realKey {
		t.Errorf("front door key must differ from real quota key, both are %q", fdKey)
	}
}

func TestIncrAndCheckFrontDoorQuota(t *testing.T) {
	s, _ := newTestTracker(t)
	ctx := context.Background()

	count, err := s.FrontDoorUsed(ctx, "fmp", 24*time.Hour)
	if err != nil || count != 0 {
		t.Fatalf("expected 0, got %d err=%v", count, err)
	}

	for i := int64(1); i <= 3; i++ {
		n, err := s.IncrFrontDoorQuota(ctx, "fmp", 24*time.Hour)
		if err != nil {
			t.Fatal(err)
		}
		if n != i {
			t.Errorf("IncrFrontDoorQuota returned %d, want %d", n, i)
		}
	}

	count, err = s.FrontDoorUsed(ctx, "fmp", 24*time.Hour)
	if err != nil || count != 3 {
		t.Fatalf("expected 3, got %d err=%v", count, err)
	}
}

func TestFrontDoorAndRealQuotaAreIndependent(t *testing.T) {
	s, _ := newTestTracker(t)
	ctx := context.Background()

	// Incrementing the front door counter must not affect the real counter.
	if _, err := s.IncrFrontDoorQuota(ctx, "fmp", 24*time.Hour); err != nil {
		t.Fatal(err)
	}
	if _, err := s.IncrFrontDoorQuota(ctx, "fmp", 24*time.Hour); err != nil {
		t.Fatal(err)
	}

	real, _ := s.Used(ctx, "fmp", 24*time.Hour)
	fd, _ := s.FrontDoorUsed(ctx, "fmp", 24*time.Hour)

	if real != 0 {
		t.Errorf("real quota should be 0, got %d", real)
	}
	if fd != 2 {
		t.Errorf("front door quota should be 2, got %d", fd)
	}
}

func TestFrontDoorQuotaWindowExpiry(t *testing.T) {
	s, mr := newTestTracker(t)
	ctx := context.Background()

	if _, err := s.IncrFrontDoorQuota(ctx, "massive", time.Minute); err != nil {
		t.Fatal(err)
	}

	mr.FastForward(2 * time.Minute)

	count, err := s.FrontDoorUsed(ctx, "massive", time.Minute)
	if err != nil || count != 0 {
		t.Errorf("expected 0 after window expiry, got %d err=%v", count, err)
	}
}

// --- AllQuotaStatus ---

func TestAllQuotaStatus(t *testing.T) {
	s, _ := newTestTracker(t)
	ctx := context.Background()

	if _, err := s.IncrQuota(ctx, "fmp", 24*time.Hour); err != nil {
		t.Fatal(err)
	}
	if _, err := s.IncrQuota(ctx, "fmp", 24*time.Hour); err != nil {
		t.Fatal(err)
	}
	if _, err := s.IncrFrontDoorQuota(ctx, "fmp", 24*time.Hour); err != nil {
		t.Fatal(err)
	}

	status, err := s.Status(ctx)
	if err != nil {
		t.Fatalf("status: %v", err)
	}

	if _, ok := status["fmp"]; !ok {
		t.Fatal("fmp missing from quota status")
	}

	fmp := status["fmp"]
	if fmp.Used != 2 {
		t.Errorf("fmp used=%v, want 2", fmp.Used)
	}
	if fmp.Limit != 250 {
		t.Errorf("fmp limit=%v, want 250", fmp.Limit)
	}
	if fmp.FrontDoorUsed != 1 {
		t.Errorf("fmp frontDoorUsed=%v, want 1", fmp.FrontDoorUsed)
	}
	if fmp.FrontDoorLimit != 200 {
		t.Errorf("fmp frontDoorLimit=%v, want 200", fmp.FrontDoorLimit)
	}

	for api := range Budgets {
		if _, ok := status[api]; !ok {
			t.Errorf("api %q missing from quota status", api)
		}
	}
}

// Releasing must never drive a counter below zero, or a burst of upstream
// failures after a window rollover would hand back quota that was never taken.
func TestReleaseQuotaDoesNotGoNegative(t *testing.T) {
	s, _ := newTestTracker(t)
	ctx := context.Background()
	q := Budgets["massive"]

	for i := 0; i < 3; i++ {
		if err := s.Release(ctx, "massive", q.Window); err != nil {
			t.Fatalf("release: %v", err)
		}
	}

	if used, _ := s.Used(ctx, "massive", q.Window); used != 0 {
		t.Errorf("real quota=%d, want 0", used)
	}
	if fd, _ := s.FrontDoorUsed(ctx, "massive", q.Window); fd != 0 {
		t.Errorf("front door quota=%d, want 0", fd)
	}
}
