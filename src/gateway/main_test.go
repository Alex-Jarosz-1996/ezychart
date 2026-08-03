package main

import (
	"net"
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

// --- Server timeouts ---

func TestServerTimeoutsAreConfigured(t *testing.T) {
	srv := newServer(":0", http.NewServeMux())

	if srv.ReadHeaderTimeout != readHeaderTimeout {
		t.Errorf("ReadHeaderTimeout=%v, want %v", srv.ReadHeaderTimeout, readHeaderTimeout)
	}
	if srv.ReadTimeout != readTimeout {
		t.Errorf("ReadTimeout=%v, want %v", srv.ReadTimeout, readTimeout)
	}
	if srv.IdleTimeout != idleTimeout {
		t.Errorf("IdleTimeout=%v, want %v", srv.IdleTimeout, idleTimeout)
	}
}

// WriteTimeout caps the entire response, so setting it would truncate the SSE
// stream on /api/chat. This test exists to stop a well-meaning "complete the
// timeouts" change from breaking streaming.
func TestWriteTimeoutStaysUnsetForSSE(t *testing.T) {
	srv := newServer(":0", http.NewServeMux())

	if srv.WriteTimeout != 0 {
		t.Errorf("WriteTimeout=%v, want 0 — a non-zero value truncates the /api/chat SSE stream", srv.WriteTimeout)
	}
}

// A connection that opens and then dribbles headers must be dropped rather than
// held open indefinitely. ReadHeaderTimeout is shortened here to keep the test
// fast; the production value is asserted separately above.
func TestSlowHeaderConnectionIsDropped(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}

	srv := newServer(ln.Addr().String(), http.NewServeMux())
	srv.ReadHeaderTimeout = 200 * time.Millisecond
	go srv.Serve(ln) //nolint:errcheck — returns ErrServerClosed on Close
	t.Cleanup(func() { srv.Close() })

	conn, err := net.Dial("tcp", ln.Addr().String())
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.Close()

	// Request headers are never terminated, so the server is left waiting.
	if _, err := conn.Write([]byte("GET /health HTTP/1.1\r\nHost: localhost\r\n")); err != nil {
		t.Fatalf("write: %v", err)
	}

	// With the timeout in place the server closes (or 408s) promptly. Without
	// it this read blocks until the deadline below.
	conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	start := time.Now()
	_, _ = conn.Read(make([]byte, 1))
	elapsed := time.Since(start)

	if elapsed > 3*time.Second {
		t.Errorf("connection held open for %v — ReadHeaderTimeout did not fire", elapsed)
	}
}
