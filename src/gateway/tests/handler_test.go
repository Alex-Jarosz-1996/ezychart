package core_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"sync"
	"testing"
	"time"

	"gateway/core"
)

func TestHandleQuotaStatus(t *testing.T) {
	gw, _ := newTestGateway(t)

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
	for api := range core.Quotas {
		if _, ok := result[api]; !ok {
			t.Errorf("api %q missing from quota status response", api)
		}
	}
}

func TestHandleAPI_ProxiesToUpstream(t *testing.T) {
	gw, _ := newTestGateway(t)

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
	gw, upstream := newTestGateway(t)
	upstreamCalls := 0
	upstream.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalls++
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"c":150.0}`))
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
	gw, _ := newTestGateway(t)
	ctx := context.Background()

	// Exhaust the FMP quota.
	q := core.Quotas["fmp"]
	for i := int64(0); i < q.Limit; i++ {
		gw.Store.IncrQuota(ctx, "fmp", q.Window)
	}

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
	gw, _ := newTestGateway(t)
	ctx := context.Background()

	// Pre-populate the cache.
	gw.Store.SetCache(ctx, "/api/chart/eod/AAPL", "", `{"data":"cached"}`, time.Hour)

	// Exhaust the FMP quota.
	q := core.Quotas["fmp"]
	for i := int64(0); i < q.Limit; i++ {
		gw.Store.IncrQuota(ctx, "fmp", q.Window)
	}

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
	gw, _ := newTestGateway(t)

	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	if w.Header().Get("X-Cache") == "HIT" {
		t.Error("auth routes must not be served from cache")
	}
}

func TestHandleAPI_UnknownPath(t *testing.T) {
	gw, _ := newTestGateway(t)

	req := httptest.NewRequest(http.MethodGet, "/api/unknown/endpoint", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	if w.Code != http.StatusOK {
		t.Errorf("status=%d, want 200", w.Code)
	}
}

// --- Front door quota handler tests ---

func TestHandleAPI_FrontDoorQuotaExceeded(t *testing.T) {
	gw, _ := newTestGateway(t)
	ctx := context.Background()

	// Exhaust the FMP front door quota (200), leaving real quota (250) intact.
	q := core.Quotas["fmp"]
	for i := int64(0); i < q.FrontDoorLimit; i++ {
		gw.Store.IncrFrontDoorQuota(ctx, "fmp", q.Window)
	}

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
	gw, _ := newTestGateway(t)
	ctx := context.Background()

	q := core.Quotas["fmp"]

	// Exhaust only the front door quota; real quota has headroom.
	for i := int64(0); i < q.FrontDoorLimit; i++ {
		gw.Store.IncrFrontDoorQuota(ctx, "fmp", q.Window)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/chart/eod/AAPL", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	// Should be blocked by front door, not by real quota.
	if w.Code != http.StatusTooManyRequests {
		t.Errorf("status=%d, want 429", w.Code)
	}

	var body map[string]any
	json.Unmarshal(w.Body.Bytes(), &body)
	if body["error"] != "front door quota exhausted" {
		t.Errorf("expected front door error, got: %v", body["error"])
	}

	// Verify real quota is untouched.
	realUsed, _ := gw.Store.CheckQuota(ctx, "fmp", q.Window)
	if realUsed != 0 {
		t.Errorf("real quota should be 0 (front door blocked first), got %d", realUsed)
	}
}

// Both counters are consumed when the slot is reserved, up front — not after
// the upstream responds.
func TestHandleAPI_BothQuotasReservedOnRequest(t *testing.T) {
	gw, _ := newTestGateway(t)
	ctx := context.Background()

	req := httptest.NewRequest(http.MethodGet, "/api/chart/eod/AAPL", nil)
	gw.HandleAPI(httptest.NewRecorder(), req)

	q := core.Quotas["fmp"]
	real, _ := gw.Store.CheckQuota(ctx, "fmp", q.Window)
	fd, _ := gw.Store.CheckFrontDoorQuota(ctx, "fmp", q.Window)

	if real != 1 {
		t.Errorf("real quota=%d, want 1", real)
	}
	if fd != 1 {
		t.Errorf("front door quota=%d, want 1", fd)
	}
}

func TestHandleAPI_CacheBypassesFrontDoorQuota(t *testing.T) {
	gw, _ := newTestGateway(t)
	ctx := context.Background()

	// Pre-populate the cache.
	gw.Store.SetCache(ctx, "/api/chart/eod/AAPL", "", `{"data":"cached"}`, time.Hour)

	// Exhaust the front door quota.
	q := core.Quotas["fmp"]
	for i := int64(0); i < q.FrontDoorLimit; i++ {
		gw.Store.IncrFrontDoorQuota(ctx, "fmp", q.Window)
	}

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
	gw, _ := newTestGateway(t)
	ctx := context.Background()

	// "massive" has the smallest limits (front door 4, real 5), keeping the
	// test fast and the arithmetic obvious.
	const api = "massive"
	q := core.Quotas[api]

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

	used, _ := gw.Store.CheckQuota(ctx, api, q.Window)
	if used > q.Limit {
		t.Errorf("quota counter reached %d, provider ceiling is %d — the real API limit was exceeded",
			used, q.Limit)
	}
}

// A reservation must be handed back when the backend cannot be reached: the
// external API was demonstrably never called, so nothing was actually spent.
// Without this, a backend outage would silently burn the day's allowance.
func TestHandleAPI_ReservationReleasedWhenUpstreamUnreachable(t *testing.T) {
	s, _ := newTestStore(t)

	// A server that is closed before use gives a guaranteed connection failure.
	dead := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	target, err := url.Parse(dead.URL)
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	dead.Close()

	gw := core.NewGateway(s, core.NewProxy(target, s), core.NewBacktestProxy(target))

	req := httptest.NewRequest(http.MethodGet, "/api/options/AAPL", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	if w.Code != http.StatusBadGateway {
		t.Fatalf("status=%d, want 502", w.Code)
	}

	ctx := context.Background()
	q := core.Quotas["massive"]

	if used, _ := s.CheckQuota(ctx, "massive", q.Window); used != 0 {
		t.Errorf("real quota=%d, want 0 — reservation was not released", used)
	}
	if fd, _ := s.CheckFrontDoorQuota(ctx, "massive", q.Window); fd != 0 {
		t.Errorf("front door quota=%d, want 0 — reservation was not released", fd)
	}
}

// When the backend answers with an error we cannot tell whether it already
// called the external API, so the reservation stands. Over-counting keeps us
// under the provider's ceiling, which is the safe way to be wrong.
func TestHandleAPI_ReservationKeptWhenUpstreamReturnsError(t *testing.T) {
	s, _ := newTestStore(t)

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, `{"detail":"upstream failed"}`, http.StatusInternalServerError)
	}))
	t.Cleanup(upstream.Close)

	target, err := url.Parse(upstream.URL)
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	gw := core.NewGateway(s, core.NewProxy(target, s), core.NewBacktestProxy(target))

	req := httptest.NewRequest(http.MethodGet, "/api/options/AAPL", nil)
	w := httptest.NewRecorder()
	gw.HandleAPI(w, req)

	if w.Code != http.StatusInternalServerError {
		t.Fatalf("status=%d, want 500", w.Code)
	}

	ctx := context.Background()
	q := core.Quotas["massive"]

	if used, _ := s.CheckQuota(ctx, "massive", q.Window); used != 1 {
		t.Errorf("real quota=%d, want 1 — a failed upstream call still consumes its reservation", used)
	}
}

// Releasing must never drive a counter below zero, or a burst of upstream
// failures after a window rollover would hand back quota that was never taken.
func TestReleaseQuotaDoesNotGoNegative(t *testing.T) {
	s, _ := newTestStore(t)
	ctx := context.Background()
	q := core.Quotas["massive"]

	for i := 0; i < 3; i++ {
		if err := s.ReleaseQuota(ctx, "massive", q.Window); err != nil {
			t.Fatalf("release: %v", err)
		}
	}

	if used, _ := s.CheckQuota(ctx, "massive", q.Window); used != 0 {
		t.Errorf("real quota=%d, want 0", used)
	}
	if fd, _ := s.CheckFrontDoorQuota(ctx, "massive", q.Window); fd != 0 {
		t.Errorf("front door quota=%d, want 0", fd)
	}
}

// --- Outbound (transport) timeouts ---

// http.DefaultTransport leaves ResponseHeaderTimeout at zero. Both proxies must
// override it, or an upstream that accepts a connection and then goes quiet
// pins the request open for as long as the client will wait.
func TestProxyTransportsBoundResponseHeaders(t *testing.T) {
	target, err := url.Parse("http://127.0.0.1:1")
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	s, _ := newTestStore(t)

	for name, proxy := range map[string]*httputil.ReverseProxy{
		"api":      core.NewProxy(target, s),
		"backtest": core.NewBacktestProxy(target),
	} {
		transport, ok := proxy.Transport.(*http.Transport)
		if !ok {
			t.Errorf("%s proxy: Transport is %T, want *http.Transport", name, proxy.Transport)
			continue
		}
		if transport.ResponseHeaderTimeout == 0 {
			t.Errorf("%s proxy: ResponseHeaderTimeout is unset — a hung upstream would never time out", name)
		}
		// Cloned from DefaultTransport, so the dial and TLS bounds must survive.
		if transport.TLSHandshakeTimeout == 0 {
			t.Errorf("%s proxy: TLSHandshakeTimeout lost when cloning DefaultTransport", name)
		}
	}
}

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
				c.Close()
			}(conn)
		}
	}()

	target, err := url.Parse("http://" + ln.Addr().String())
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	s, _ := newTestStore(t)
	proxy := core.NewProxy(target, s)
	proxy.Transport.(*http.Transport).ResponseHeaderTimeout = 300 * time.Millisecond

	gw := core.NewGateway(s, proxy, core.NewBacktestProxy(target))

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
	q := core.Quotas["massive"]
	if used, _ := s.CheckQuota(context.Background(), "massive", q.Window); used != 0 {
		t.Errorf("real quota=%d, want 0 — reservation not released after upstream timeout", used)
	}
}
