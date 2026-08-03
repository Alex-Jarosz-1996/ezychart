package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/golang-jwt/jwt/v5"

	"gateway/core"
)

// newTestMux builds the real gateway routing table backed by miniredis and a
// fake upstream, and reports how many times the upstream was called.
func newTestMux(t *testing.T) (*http.ServeMux, *int) {
	t.Helper()

	jwtSecret = []byte("test-secret")

	mr := miniredis.RunT(t)
	store := core.NewStore(mr.Addr())

	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"symbol":"AAPL","c":150.0}`))
	}))
	t.Cleanup(upstream.Close)

	target, err := url.Parse(upstream.URL)
	if err != nil {
		t.Fatalf("parse upstream URL: %v", err)
	}

	gw := core.NewGateway(store, core.NewProxy(target, store), core.NewBacktestProxy(target))
	return newMux(gw), &calls
}

func validToken(t *testing.T) string {
	t.Helper()
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"exp": time.Now().Add(time.Hour).Unix(),
	})
	signed, err := token.SignedString(jwtSecret)
	if err != nil {
		t.Fatalf("sign token: %v", err)
	}
	return signed
}

func TestAPIRequiresAuth(t *testing.T) {
	mux, _ := newTestMux(t)

	req := httptest.NewRequest(http.MethodGet, "/api/quote/AAPL", nil)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)

	if w.Code != http.StatusUnauthorized {
		t.Fatalf("status=%d, want 401 for unauthenticated /api/ request", w.Code)
	}
}

func TestAPIRejectsInvalidToken(t *testing.T) {
	mux, _ := newTestMux(t)

	req := httptest.NewRequest(http.MethodGet, "/api/quote/AAPL", nil)
	req.Header.Set("Authorization", "Bearer not-a-real-token")
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)

	if w.Code != http.StatusUnauthorized {
		t.Fatalf("status=%d, want 401 for invalid token", w.Code)
	}
}

func TestAPIAllowsValidToken(t *testing.T) {
	mux, calls := newTestMux(t)

	req := httptest.NewRequest(http.MethodGet, "/api/quote/AAPL", nil)
	req.Header.Set("Authorization", "Bearer "+validToken(t))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("status=%d, want 200 for authenticated request", w.Code)
	}
	if *calls != 1 {
		t.Errorf("upstream calls=%d, want 1", *calls)
	}
}

// The bug this guards against: a cache hit is served by the gateway and never
// reaches FastAPI, so without gateway-level auth a warm cache leaked data to
// unauthenticated callers.
func TestCachedResponseIsNotServedWithoutAuth(t *testing.T) {
	mux, calls := newTestMux(t)

	// Warm the cache with an authenticated request.
	warm := httptest.NewRequest(http.MethodGet, "/api/quote/AAPL", nil)
	warm.Header.Set("Authorization", "Bearer "+validToken(t))
	mux.ServeHTTP(httptest.NewRecorder(), warm)
	if *calls != 1 {
		t.Fatalf("upstream calls=%d after warming, want 1", *calls)
	}

	// Confirm the cache is actually warm.
	hit := httptest.NewRequest(http.MethodGet, "/api/quote/AAPL", nil)
	hit.Header.Set("Authorization", "Bearer "+validToken(t))
	hw := httptest.NewRecorder()
	mux.ServeHTTP(hw, hit)
	if hw.Header().Get("X-Cache") != "HIT" {
		t.Fatalf("X-Cache=%q, want HIT — cache did not warm, test is not exercising the bug", hw.Header().Get("X-Cache"))
	}

	// The same request without a token must be rejected, not served from cache.
	anon := httptest.NewRequest(http.MethodGet, "/api/quote/AAPL", nil)
	aw := httptest.NewRecorder()
	mux.ServeHTTP(aw, anon)

	if aw.Code != http.StatusUnauthorized {
		t.Fatalf("status=%d, want 401 — cached response leaked to unauthenticated caller", aw.Code)
	}
	if body := aw.Body.String(); strings.Contains(body, "150") {
		t.Errorf("response body leaked cached data: %s", body)
	}
}

func TestLoginRouteIsPublic(t *testing.T) {
	mux, calls := newTestMux(t)

	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)

	if w.Code == http.StatusUnauthorized {
		t.Fatal("login must be reachable without a token")
	}
	if *calls != 1 {
		t.Errorf("upstream calls=%d, want 1 — login should proxy to the backend", *calls)
	}
}

// Browsers do not attach credentials to a CORS preflight, so OPTIONS must pass
// through or cross-origin dev (localhost:5173 -> localhost:8080) breaks.
func TestPreflightIsNotBlocked(t *testing.T) {
	mux, _ := newTestMux(t)

	req := httptest.NewRequest(http.MethodOptions, "/api/quote/AAPL", nil)
	req.Header.Set("Origin", "http://localhost:5173")
	req.Header.Set("Access-Control-Request-Method", "GET")
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)

	if w.Code == http.StatusUnauthorized {
		t.Error("CORS preflight must not require authentication")
	}
}

func TestQuotaStatusRequiresAuth(t *testing.T) {
	mux, _ := newTestMux(t)

	req := httptest.NewRequest(http.MethodGet, "/api/quota/status", nil)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)

	if w.Code != http.StatusUnauthorized {
		t.Fatalf("status=%d, want 401", w.Code)
	}
}

func TestHealthIsPublic(t *testing.T) {
	mux, _ := newTestMux(t)

	req := httptest.NewRequest(http.MethodGet, "/health", nil)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("status=%d, want 200 — health must stay public for container checks", w.Code)
	}
}
