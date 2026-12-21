package middleware

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
)

var discardLogger = slog.New(slog.NewTextHandler(io.Discard, nil))

// --- rate limiter ---

// newTestLimiter returns a limiter backed by an in-process Redis, plus the
// server handle so tests can advance its clock.
func newTestLimiter(t *testing.T) (*RateLimiter, *miniredis.Miniredis) {
	t.Helper()
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	return NewRateLimiter(rdb, RateLimit, RateWindow, discardLogger), mr
}

func TestAllow_FirstRequest(t *testing.T) {
	l, _ := newTestLimiter(t)

	if !l.Allow(context.Background(), "1.2.3.4") {
		t.Fatal("expected first request to be allowed")
	}
}

func TestAllow_Exhausted(t *testing.T) {
	l, _ := newTestLimiter(t)
	ctx := context.Background()
	ip := "2.3.4.5"

	for i := range RateLimit {
		if !l.Allow(ctx, ip) {
			t.Fatalf("request %d should be allowed", i+1)
		}
	}
	if l.Allow(ctx, ip) {
		t.Fatal("expected request past the limit to be denied")
	}
}

func TestAllow_LimitIsPerIP(t *testing.T) {
	l, _ := newTestLimiter(t)
	ctx := context.Background()

	for range RateLimit {
		l.Allow(ctx, "4.4.4.4")
	}
	if !l.Allow(ctx, "5.5.5.5") {
		t.Fatal("a different IP must have its own budget")
	}
}

func TestAllow_WindowReset(t *testing.T) {
	l, mr := newTestLimiter(t)
	ctx := context.Background()
	ip := "3.4.5.6"

	for range RateLimit {
		l.Allow(ctx, ip)
	}
	if l.Allow(ctx, ip) {
		t.Fatal("expected the limit to be reached")
	}

	// Expire the counter the way Redis would at the end of the window.
	mr.FastForward(RateWindow + time.Second)

	if !l.Allow(ctx, ip) {
		t.Fatal("expected requests to be allowed again after the window expired")
	}
}

// The reason this moved off a process-local map: two instances of the service
// must draw down one shared budget, not one each. Against the old map this
// would have allowed 2x the limit.
func TestAllow_BudgetIsSharedAcrossInstances(t *testing.T) {
	mr := miniredis.RunT(t)
	ctx := context.Background()
	ip := "6.6.6.6"

	newInstance := func() *RateLimiter {
		return NewRateLimiter(
			redis.NewClient(&redis.Options{Addr: mr.Addr()}),
			RateLimit, RateWindow, discardLogger,
		)
	}
	a, b := newInstance(), newInstance()

	// Split the budget across the two instances.
	half := RateLimit / 2
	for range half {
		if !a.Allow(ctx, ip) {
			t.Fatal("instance A should still be within budget")
		}
	}
	for range RateLimit - half {
		if !b.Allow(ctx, ip) {
			t.Fatal("instance B should still be within budget")
		}
	}

	// The budget is now spent, whichever instance is asked.
	if a.Allow(ctx, ip) {
		t.Error("instance A allowed a request past the shared limit")
	}
	if b.Allow(ctx, ip) {
		t.Error("instance B allowed a request past the shared limit")
	}
}

// Checking and incrementing must be one atomic step, or concurrent requests all
// read the same pre-increment count and pass together.
func TestAllow_ConcurrentRequestsDoNotExceedLimit(t *testing.T) {
	l, _ := newTestLimiter(t)
	ctx := context.Background()
	ip := "7.7.7.7"

	const concurrent = 100
	var wg sync.WaitGroup
	var mu sync.Mutex
	allowed := 0

	start := make(chan struct{})
	for range concurrent {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			if l.Allow(ctx, ip) {
				mu.Lock()
				allowed++
				mu.Unlock()
			}
		}()
	}
	close(start)
	wg.Wait()

	if allowed != RateLimit {
		t.Errorf("allowed=%d, want exactly %d — the check is not atomic", allowed, RateLimit)
	}
}

// A Redis outage must not take backtesting offline: the limiter fails open.
func TestAllow_FailsOpenWhenRedisUnavailable(t *testing.T) {
	l, mr := newTestLimiter(t)
	mr.Close() // Redis is now unreachable

	if !l.Allow(context.Background(), "8.8.8.8") {
		t.Error("expected the limiter to fail open when Redis is unreachable")
	}
}

// --- clientIP ---

func TestClientIP_XRealIP(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("X-Real-IP", "10.0.0.1")
	req.Header.Set("X-Forwarded-For", "10.0.0.2")
	if got := ClientIP(req); got != "10.0.0.1" {
		t.Fatalf("want 10.0.0.1, got %s", got)
	}
}

// X-Forwarded-For is set by the client, so trusting it let a caller claim a
// new IP — and a new rate-limit budget — on every request. It is ignored now;
// the connection's address is used instead.
func TestClientIP_IgnoresXForwardedFor(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.RemoteAddr = "10.0.0.9:4321"
	req.Header.Set("X-Forwarded-For", "10.0.0.2, 10.0.0.3")
	if got := ClientIP(req); got != "10.0.0.9" {
		t.Fatalf("want 10.0.0.9, got %s", got)
	}
}

func TestClientIP_RemoteAddr(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.RemoteAddr = "10.0.0.3:12345"
	if got := ClientIP(req); got != "10.0.0.3" {
		t.Fatalf("want 10.0.0.3, got %s", got)
	}
}

func TestRateLimitByIP(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })

	t.Run("rejects past the budget with Retry-After", func(t *testing.T) {
		l, _ := newTestLimiter(t)
		h := RateLimitByIP(l, ok)
		var last *httptest.ResponseRecorder
		for range RateLimit + 1 {
			last = httptest.NewRecorder()
			h.ServeHTTP(last, httptest.NewRequest(http.MethodPost, "/", nil))
		}
		if last.Code != http.StatusTooManyRequests {
			t.Fatalf("status = %d, want 429", last.Code)
		}
		if got := last.Header().Get("Retry-After"); got != "60" {
			t.Errorf("Retry-After = %q, want 60", got)
		}
	})

	t.Run("a spoofed X-Forwarded-For does not buy a fresh budget", func(t *testing.T) {
		l, _ := newTestLimiter(t)
		h := RateLimitByIP(l, ok)
		var last *httptest.ResponseRecorder
		for i := range RateLimit + 1 {
			req := httptest.NewRequest(http.MethodPost, "/", nil)
			req.Header.Set("X-Forwarded-For", fmt.Sprintf("203.0.113.%d", i))
			last = httptest.NewRecorder()
			h.ServeHTTP(last, req)
		}
		if last.Code != http.StatusTooManyRequests {
			t.Fatalf("status = %d, want 429", last.Code)
		}
	})

	t.Run("lets requests through when Redis is down", func(t *testing.T) {
		l, mr := newTestLimiter(t)
		mr.Close()
		w := httptest.NewRecorder()
		RateLimitByIP(l, ok).ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/", nil))
		if w.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", w.Code)
		}
	})
}
