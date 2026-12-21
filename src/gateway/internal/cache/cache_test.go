package cache

import (
	"context"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
)

func newTestCache(t *testing.T) (*Cache, *miniredis.Miniredis) {
	t.Helper()
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	t.Cleanup(func() { _ = rdb.Close() })
	return New(rdb), mr
}

func TestCacheKey(t *testing.T) {
	tests := []struct {
		path, query, want string
	}{
		{"/api/quote/AAPL", "", "cache:/api/quote/AAPL"},
		{"/api/chart/eod/AAPL", "range=1y", "cache:/api/chart/eod/AAPL?range=1y"},
	}
	for _, tt := range tests {
		got := Key(tt.path, tt.query)
		if got != tt.want {
			t.Errorf("CacheKey(%q, %q) = %q, want %q", tt.path, tt.query, got, tt.want)
		}
	}
}

func TestGetSetCache(t *testing.T) {
	c, _ := newTestCache(t)
	ctx := context.Background()

	// Miss on empty store.
	_, hit, err := c.Get(ctx, "/api/quote/AAPL", "")
	if err != nil || hit {
		t.Fatalf("expected miss, got hit=%v err=%v", hit, err)
	}

	// Store a value.
	body := `{"c":150.0}`
	if err := c.Set(ctx, "/api/quote/AAPL", "", body, time.Minute); err != nil {
		t.Fatal(err)
	}

	// Hit returns the stored value.
	got, hit, err := c.Get(ctx, "/api/quote/AAPL", "")
	if err != nil || !hit {
		t.Fatalf("expected hit, got hit=%v err=%v", hit, err)
	}
	if got != body {
		t.Errorf("got %q, want %q", got, body)
	}
}

func TestCacheExpiry(t *testing.T) {
	c, mr := newTestCache(t)
	ctx := context.Background()

	if err := c.Set(ctx, "/api/quote/AAPL", "", `{}`, 100*time.Millisecond); err != nil {
		t.Fatal(err)
	}

	mr.FastForward(200 * time.Millisecond)

	_, hit, err := c.Get(ctx, "/api/quote/AAPL", "")
	if err != nil || hit {
		t.Errorf("expected miss after expiry, got hit=%v err=%v", hit, err)
	}
}
