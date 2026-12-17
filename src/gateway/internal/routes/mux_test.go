package routes

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/redis/go-redis/v9"

	"gateway/internal/cache"
	"gateway/internal/middleware"
	"gateway/internal/proxy"
	"gateway/internal/quota"
)

var testSecret = []byte("test-secret-that-is-at-least-32-bytes")

// newTestMux builds the real gateway routing table backed by miniredis and a
// fake upstream, and reports how many times the upstream was called.
func newTestMux(t *testing.T) (*http.ServeMux, *int) {
	t.Helper()

	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls++
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"symbol":"AAPL","c":150.0}`))
	}))
	t.Cleanup(upstream.Close)

	gw := newGatewayTo(t, mustParse(t, upstream.URL))
	return NewMux(gw.Gateway, testSecret, discardLogger), &calls
}

func validToken(t *testing.T) string {
	t.Helper()
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"exp": time.Now().Add(time.Hour).Unix(),
	})
	signed, err := token.SignedString(testSecret)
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

// Errors logged deep in the proxy carry the id of the request that caused
// them, so a 502 can be traced from the access log to its cause.
func TestProxyErrorLogCarriesRequestID(t *testing.T) {
	dead := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	target := mustParse(t, dead.URL)
	dead.Close()

	var buf bytes.Buffer
	logger := slog.New(middleware.WithRequestID(slog.NewJSONHandler(&buf, nil)))
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	t.Cleanup(func() { _ = rdb.Close() })
	responses, quotas := cache.New(rdb), quota.NewTracker(rdb)
	gw := NewGateway(responses, quotas, proxy.NewAPI(target, responses, quotas, logger), proxy.NewBacktest(target, logger), logger)
	handler := middleware.AccessLog(logger, NewMux(gw, testSecret, logger))

	req := httptest.NewRequest(http.MethodGet, "/api/quote/AAPL", nil)
	req.Header.Set("Authorization", "Bearer "+validToken(t))
	req.Header.Set("X-Request-ID", "trace-me")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, req)

	if w.Code != http.StatusBadGateway {
		t.Fatalf("status=%d, want 502", w.Code)
	}
	found := false
	for _, raw := range strings.Split(strings.TrimSpace(buf.String()), "\n") {
		var line map[string]any
		if err := json.Unmarshal([]byte(raw), &line); err != nil {
			t.Fatalf("log line is not JSON: %v", err)
		}
		if line["msg"] == "proxy error" {
			found = true
			if line["request_id"] != "trace-me" {
				t.Errorf("proxy error logged with request_id %v, want trace-me", line["request_id"])
			}
		}
	}
	if !found {
		t.Errorf("no proxy error logged: %s", buf.String())
	}
}
