package routes

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"strconv"
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"

	"gateway/internal/cache"
	"gateway/internal/proxy"
	"gateway/internal/quota"
)

var discardLogger = slog.New(slog.NewTextHandler(io.Discard, nil))

// testGateway is a Gateway wired to miniredis, with handles for tests to seed
// Redis, swap the upstream and tune the API proxy.
type testGateway struct {
	*Gateway
	upstream *httptest.Server
	apiProxy *httputil.ReverseProxy
	redis    *miniredis.Miniredis
}

// newTestGateway builds a Gateway wired to a fake upstream that returns a fixed
// JSON body for any path.
func newTestGateway(t *testing.T) testGateway {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"symbol":"AAPL","c":150.0}`))
	}))
	t.Cleanup(upstream.Close)

	gw := newGatewayTo(t, mustParse(t, upstream.URL))
	gw.upstream = upstream
	return gw
}

// newGatewayTo builds a Gateway whose API and backtest proxies both target
// target, backed by a fresh miniredis.
func newGatewayTo(t *testing.T, target *url.URL) testGateway {
	t.Helper()
	mr := miniredis.RunT(t)
	// No retries: tests that stop Redis check the outcome, not go-redis's backoff.
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr(), MaxRetries: -1})
	t.Cleanup(func() { _ = rdb.Close() })

	responses := cache.New(rdb)
	quotas := quota.NewTracker(rdb)
	apiProxy := proxy.NewAPI(target, responses, quotas, discardLogger)
	return testGateway{
		Gateway:  NewGateway(responses, quotas, apiProxy, proxy.NewBacktest(target, discardLogger), discardLogger),
		apiProxy: apiProxy,
		redis:    mr,
	}
}

// setCount sets a quota counter directly, as if n requests had been counted.
func (g testGateway) setCount(t *testing.T, key string, n int64) {
	t.Helper()
	if err := g.redis.Set(key, strconv.FormatInt(n, 10)); err != nil {
		t.Fatalf("set %s: %v", key, err)
	}
}

func mustParse(t *testing.T, raw string) *url.URL {
	t.Helper()
	parsed, err := url.Parse(raw)
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	return parsed
}
