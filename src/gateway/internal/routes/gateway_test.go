package routes

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"gateway/internal/quota"
)

func TestHandleQuotaStatus(t *testing.T) {
	gw := newTestGateway(t)

	req := httptest.NewRequest(http.MethodGet, "/api/quota/status", nil)
	w := httptest.NewRecorder()
	gw.HandleQuotaStatus(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("status=%d, want 200", w.Code)
	}

	var result map[string]map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatalf("invalid JSON: %v", err)
	}
	for api := range quota.Budgets {
		if _, ok := result[api]; !ok {
			t.Errorf("api %q missing from quota status response", api)
		}
	}
}

func TestHandleAPI_ProxiesToUpstream(t *testing.T) {
	gw := newTestGateway(t)

	req := httptest.NewRequest(http.MethodGet, "/api/quote/AAPL", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("status=%d, want 200", w.Code)
	}
	if w.Header().Get("X-Cache") == "HIT" {
		t.Error("first request should not be a cache hit")
	}
}

func TestHandleAPI_CacheHit(t *testing.T) {
	gw := newTestGateway(t)
	upstreamCalls := 0
	gw.upstream.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalls++
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"c":150.0}`))
	})

	// First request populates the cache.
	req1 := httptest.NewRequest(http.MethodGet, "/api/quote/AAPL", nil)
	gw.HandleAPI(httptest.NewRecorder(), req1)

	// Second request should be served from cache.
	req2 := httptest.NewRequest(http.MethodGet, "/api/quote/AAPL", nil)
	w2 := httptest.NewRecorder()
	gw.HandleAPI(w2, req2)

	if w2.Header().Get("X-Cache") != "HIT" {
		t.Error("second request should be a cache hit")
	}
	if upstreamCalls != 1 {
		t.Errorf("upstream called %d times, want 1", upstreamCalls)
	}
}

func TestHandleAPI_QuotaExceeded(t *testing.T) {
	gw := newTestGateway(t)

	// Exhaust the FMP quota.
	q := quota.Budgets["fmp"]
	gw.setCount(t, quota.Key("fmp", q.Window), q.Limit)

	req := httptest.NewRequest(http.MethodGet, "/api/chart/eod/AAPL", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	if w.Code != http.StatusTooManyRequests {
		t.Errorf("status=%d, want 429", w.Code)
	}

	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["api"] != "fmp" {
		t.Errorf("error body api=%v, want fmp", body["api"])
	}
}

func TestHandleAPI_CacheBypassesQuotaCheck(t *testing.T) {
	gw := newTestGateway(t)
	ctx := context.Background()

	// Pre-populate the cache.
	if err := gw.responses.Set(ctx, "/api/chart/eod/AAPL", "", `{"data":"cached"}`, time.Hour); err != nil {
		t.Fatal(err)
	}

	// Exhaust the FMP quota.
	q := quota.Budgets["fmp"]
	gw.setCount(t, quota.Key("fmp", q.Window), q.Limit)

	// Cache hit should return 200 even with quota exhausted.
	req := httptest.NewRequest(http.MethodGet, "/api/chart/eod/AAPL", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	if w.Code != http.StatusOK {
		t.Errorf("status=%d, want 200 (cache hit should bypass quota)", w.Code)
	}
	if w.Header().Get("X-Cache") != "HIT" {
		t.Error("expected X-Cache: HIT")
	}
}

func TestHandleAPI_AuthBypassesCache(t *testing.T) {
	gw := newTestGateway(t)

	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	if w.Header().Get("X-Cache") == "HIT" {
		t.Error("auth routes must not be served from cache")
	}
}

func TestHandleAPI_UnknownPath(t *testing.T) {
	gw := newTestGateway(t)

	req := httptest.NewRequest(http.MethodGet, "/api/unknown/endpoint", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	if w.Code != http.StatusOK {
		t.Errorf("status=%d, want 200", w.Code)
	}
}

// --- Front door quota handler tests ---

func TestHandleAPI_FrontDoorQuotaExceeded(t *testing.T) {
	gw := newTestGateway(t)

	// Exhaust the FMP front door quota (200), leaving real quota (250) intact.
	q := quota.Budgets["fmp"]
	gw.setCount(t, quota.FrontDoorKey("fmp", q.Window), q.FrontDoorLimit)

	req := httptest.NewRequest(http.MethodGet, "/api/chart/eod/AAPL", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	if w.Code != http.StatusTooManyRequests {
		t.Errorf("status=%d, want 429", w.Code)
	}

	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["error"] != "front door quota exhausted" {
		t.Errorf("error=%v, want 'front door quota exhausted'", body["error"])
	}
	if body["api"] != "fmp" {
		t.Errorf("api=%v, want fmp", body["api"])
	}
}

func TestHandleAPI_FrontDoorBlocksBeforeRealQuota(t *testing.T) {
	gw := newTestGateway(t)
	ctx := context.Background()

	q := quota.Budgets["fmp"]

	// Exhaust only the front door quota; real quota has headroom.
	gw.setCount(t, quota.FrontDoorKey("fmp", q.Window), q.FrontDoorLimit)

	req := httptest.NewRequest(http.MethodGet, "/api/chart/eod/AAPL", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	// Should be blocked by front door, not by real quota.
	if w.Code != http.StatusTooManyRequests {
		t.Errorf("status=%d, want 429", w.Code)
	}

	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["error"] != "front door quota exhausted" {
		t.Errorf("expected front door error, got: %v", body["error"])
	}

	// Verify real quota is untouched.
	realUsed, _ := gw.quotas.Used(ctx, "fmp", q.Window)
	if realUsed != 0 {
		t.Errorf("real quota should be 0 (front door blocked first), got %d", realUsed)
	}
}

// Both counters are consumed when the slot is reserved, up front — not after
// the upstream responds.
func TestHandleAPI_BothQuotasReservedOnRequest(t *testing.T) {
	gw := newTestGateway(t)
	ctx := context.Background()

	req := httptest.NewRequest(http.MethodGet, "/api/chart/eod/AAPL", nil)
	gw.HandleAPI(httptest.NewRecorder(), req)

	q := quota.Budgets["fmp"]
	real, _ := gw.quotas.Used(ctx, "fmp", q.Window)
	fd, _ := gw.quotas.FrontDoorUsed(ctx, "fmp", q.Window)

	if real != 1 {
		t.Errorf("real quota=%d, want 1", real)
	}
	if fd != 1 {
		t.Errorf("front door quota=%d, want 1", fd)
	}
}

func TestHandleAPI_CacheBypassesFrontDoorQuota(t *testing.T) {
	gw := newTestGateway(t)
	ctx := context.Background()

	// Pre-populate the cache.
	if err := gw.responses.Set(ctx, "/api/chart/eod/AAPL", "", `{"data":"cached"}`, time.Hour); err != nil {
		t.Fatal(err)
	}

	// Exhaust the front door quota.
	q := quota.Budgets["fmp"]
	gw.setCount(t, quota.FrontDoorKey("fmp", q.Window), q.FrontDoorLimit)

	// Cache hit should still return 200.
	req := httptest.NewRequest(http.MethodGet, "/api/chart/eod/AAPL", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	if w.Code != http.StatusOK {
		t.Errorf("status=%d, want 200 (cache hit should bypass front door quota)", w.Code)
	}
	if w.Header().Get("X-Cache") != "HIT" {
		t.Error("expected X-Cache: HIT")
	}
}

// Concurrent requests must not be able to overshoot the quota. The limit is
// only meaningful if checking and consuming it happen as one atomic step —
// otherwise every in-flight request reads the same pre-increment count, they
// all decide there is headroom, and the provider's real ceiling is blown.
func TestHandleAPI_ConcurrentRequestsDoNotOvershootQuota(t *testing.T) {
	gw := newTestGateway(t)
	ctx := context.Background()

	// "massive" has the smallest limits (front door 4, real 5), keeping the
	// test fast and the arithmetic obvious.
	const api = "massive"
	q := quota.Budgets[api]

	const concurrent = 50
	var wg sync.WaitGroup
	codes := make([]int, concurrent)
	cached := make([]string, concurrent)

	// Each goroutine requests a distinct symbol so no response can be served
	// from cache — a cache hit legitimately bypasses the quota, and counting
	// those would hide whether the reservation itself is holding.
	start := make(chan struct{})
	for i := 0; i < concurrent; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			path := fmt.Sprintf("/api/options/SYM%d", idx)
			req := httptest.NewRequest(http.MethodGet, path, nil)
			w := httptest.NewRecorder()
			<-start // release all goroutines at once to maximise contention
			gw.HandleAPI(w, req)
			codes[idx] = w.Code
			cached[idx] = w.Header().Get("X-Cache")
		}(i)
	}
	close(start)
	wg.Wait()

	allowed := 0
	for i, c := range codes {
		if c == http.StatusOK && cached[i] != "HIT" {
			allowed++
		}
	}

	if int64(allowed) > q.FrontDoorLimit {
		t.Errorf("%d requests were allowed through, front door limit is %d — quota check is not atomic",
			allowed, q.FrontDoorLimit)
	}

	used, _ := gw.quotas.Used(ctx, api, q.Window)
	if used > q.Limit {
		t.Errorf("quota counter reached %d, provider ceiling is %d — the real API limit was exceeded",
			used, q.Limit)
	}
}

// A reservation must be handed back when the backend cannot be reached: the
// external API was demonstrably never called, so nothing was actually spent.
// Without this, a backend outage would silently burn the day's allowance.
func TestHandleAPI_ReservationReleasedWhenUpstreamUnreachable(t *testing.T) {
	// A server that is closed before use gives a guaranteed connection failure.
	dead := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	target := mustParse(t, dead.URL)
	dead.Close()

	gw := newGatewayTo(t, target)

	req := httptest.NewRequest(http.MethodGet, "/api/options/AAPL", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	if w.Code != http.StatusBadGateway {
		t.Fatalf("status=%d, want 502", w.Code)
	}

	ctx := context.Background()
	q := quota.Budgets["massive"]

	if used, _ := gw.quotas.Used(ctx, "massive", q.Window); used != 0 {
		t.Errorf("real quota=%d, want 0 — reservation was not released", used)
	}
	if fd, _ := gw.quotas.FrontDoorUsed(ctx, "massive", q.Window); fd != 0 {
		t.Errorf("front door quota=%d, want 0 — reservation was not released", fd)
	}
}

// When the backend answers with an error we cannot tell whether it already
// called the external API, so the reservation stands. Over-counting keeps us
// under the provider's ceiling, which is the safe way to be wrong.
func TestHandleAPI_ReservationKeptWhenUpstreamReturnsError(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, `{"detail":"upstream failed"}`, http.StatusInternalServerError)
	}))
	t.Cleanup(upstream.Close)

	gw := newGatewayTo(t, mustParse(t, upstream.URL))

	req := httptest.NewRequest(http.MethodGet, "/api/options/AAPL", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	if w.Code != http.StatusInternalServerError {
		t.Fatalf("status=%d, want 500", w.Code)
	}

	ctx := context.Background()
	q := quota.Budgets["massive"]

	if used, _ := gw.quotas.Used(ctx, "massive", q.Window); used != 1 {
		t.Errorf("real quota=%d, want 1 — a failed upstream call still consumes its reservation", used)
	}
}

// --- Outbound (transport) timeouts ---

// An upstream that accepts the connection and never writes a response must
// produce a 502, not hang. The timeout is shortened here to keep the test fast;
// the production value is asserted above.
func TestProxyReturns502WhenUpstreamNeverResponds(t *testing.T) {
	// Accept connections but never reply.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer ln.Close()

	done := make(chan struct{})
	defer close(done)
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			// Hold the connection open, writing nothing.
			go func(c net.Conn) {
				<-done
				_ = c.Close()
			}(conn)
		}
	}()

	gw := newGatewayTo(t, mustParse(t, "http://"+ln.Addr().String()))
	gw.apiProxy.Transport.(*http.Transport).ResponseHeaderTimeout = 300 * time.Millisecond

	req := httptest.NewRequest(http.MethodGet, "/api/options/AAPL", nil)
	w := httptest.NewRecorder()

	start := time.Now()
	gw.HandleAPI(w, req)
	elapsed := time.Since(start)

	if w.Code != http.StatusBadGateway {
		t.Errorf("status=%d, want 502", w.Code)
	}
	if elapsed > 5*time.Second {
		t.Errorf("took %v — the request was not bounded by ResponseHeaderTimeout", elapsed)
	}

	// A hung upstream never called the external API, so the reservation must
	// have been handed back (same contract as an unreachable backend).
	q := quota.Budgets["massive"]
	if used, _ := gw.quotas.Used(context.Background(), "massive", q.Window); used != 0 {
		t.Errorf("real quota=%d, want 0 — reservation not released after upstream timeout", used)
	}
}

// --- Redis unavailable ---

// Quota status used to report zero usage when Redis could not be read. It now
// says it does not know.
func TestHandleQuotaStatus_RedisDownIs503(t *testing.T) {
	gw := newTestGateway(t)
	gw.redis.Close()

	w := httptest.NewRecorder()
	gw.HandleQuotaStatus(w, httptest.NewRequest(http.MethodGet, "/api/quota/status", nil))

	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("status=%d, want 503", w.Code)
	}
	var body map[string]string
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil || body["error"] != "quota status unavailable" {
		t.Errorf("body=%s, want the quota status error", w.Body.String())
	}
}

// With Redis down a cacheable request is neither served from cache nor
// refused: the cache read counts as a miss and quota fails open.
func TestHandleAPI_RedisDownStillProxies(t *testing.T) {
	gw := newTestGateway(t)
	gw.redis.Close()

	w := httptest.NewRecorder()
	gw.HandleAPI(w, httptest.NewRequest(http.MethodGet, "/api/quote/AAPL", nil))

	if w.Code != http.StatusOK || w.Header().Get("X-Cache") == "HIT" {
		t.Fatalf("status=%d X-Cache=%q, want a proxied 200", w.Code, w.Header().Get("X-Cache"))
	}
}
