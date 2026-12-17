package core

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Gateway is the HTTP handler. It checks the Redis cache, enforces API quotas,
// and proxies requests to the FastAPI backend or backtest service.
type Gateway struct {
	Store         *Store
	Proxy         *httputil.ReverseProxy
	BacktestProxy *httputil.ReverseProxy
}

// NewGateway creates a Gateway wired to the given store and proxies.
func NewGateway(store *Store, proxy *httputil.ReverseProxy, backtestProxy *httputil.ReverseProxy) *Gateway {
	return &Gateway{Store: store, Proxy: proxy, BacktestProxy: backtestProxy}
}

// HandleAPI is the main entry point for all /api/* requests except /api/quota/status.
func (g *Gateway) HandleAPI(w http.ResponseWriter, r *http.Request) {
	// Backtest requests bypass quota and cache — route directly to the backtest service.
	if strings.HasPrefix(r.URL.Path, "/api/backtest/") {
		g.BacktestProxy.ServeHTTP(w, r)
		return
	}

	ctx := r.Context()
	rule, hasRule := RuleFor(r.URL.Path)

	// Pass through requests that match no rule (unknown paths).
	if !hasRule {
		g.Proxy.ServeHTTP(w, r)
		return
	}

	// Only cache GET requests with a positive TTL.
	shouldCache := rule.CacheTTL > 0 && r.Method == http.MethodGet

	// --- Cache check ---
	if shouldCache {
		if body, hit, err := g.Store.GetCache(ctx, r.URL.Path, r.URL.RawQuery); err == nil && hit {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("X-Cache", "HIT")
			w.Write([]byte(body))
			return
		}
	}

	// --- Quota reservation ---
	//
	// The slot is claimed before the upstream call rather than counted after a
	// successful one. Checking and consuming in a single atomic step is what
	// makes the limit hold under concurrency; counting afterwards let every
	// in-flight request read the same pre-increment total and proceed.
	//
	// The trade-off is that a request which fails upstream still consumes its
	// reservation. That errs towards under-using the provider's quota, which is
	// the safe direction — the reservation is given back only when the upstream
	// was demonstrably never reached (see NewProxy's ErrorHandler).
	if rule.API != "" {
		if q, ok := Quotas[rule.API]; ok {
			decision, err := g.Store.ReserveQuota(ctx, rule.API, q)
			switch {
			case err != nil:
				// Fail open: Redis being unavailable should degrade quota
				// accounting, not take the whole API down.
				slog.Warn("quota reservation failed — allowing request",
					"api", rule.API, "error", err)
			case !decision.Allowed:
				writeQuotaExhausted(w, rule.API, q, decision)
				return
			}
		}
	}

	// Attach the rule to the request context so the proxy hooks can reach it:
	// ModifyResponse uses it to decide what to cache, and ErrorHandler uses it
	// to release the reservation when the upstream turns out to be unreachable.
	r = r.WithContext(withRouteRule(ctx, rule))
	g.Proxy.ServeHTTP(w, r)
}

// writeQuotaExhausted renders the 429 for a rejected reservation, reporting
// whichever ceiling was actually hit.
func writeQuotaExhausted(w http.ResponseWriter, api string, q ApiQuota, d QuotaDecision) {
	message, used, limit := "quota exhausted", d.RealUsed, q.Limit
	if d.DeniedBy == FrontDoorLimit {
		message, used, limit = "front door quota exhausted", d.FrontDoorUsed, q.FrontDoorLimit
	}

	w.Header().Set("Retry-After", strconv.Itoa(int(q.Window.Seconds())))
	WriteJSON(w, http.StatusTooManyRequests, map[string]any{
		"error":  message,
		"api":    api,
		"used":   used,
		"limit":  limit,
		"window": q.Window.String(),
	})
}

// HandleQuotaStatus serves GET /api/quota/status directly from Redis data.
func (g *Gateway) HandleQuotaStatus(w http.ResponseWriter, r *http.Request) {
	WriteJSON(w, http.StatusOK, g.Store.AllQuotaStatus(r.Context()))
}

// WriteJSON sends v as a JSON response with the given status code.
func WriteJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

// WriteJSONError sends the gateway's standard {"error": message} body.
func WriteJSONError(w http.ResponseWriter, status int, message string) {
	WriteJSON(w, status, map[string]string{"error": message})
}

// responseHeaderTimeout bounds how long the gateway waits for an upstream to
// begin replying. http.DefaultTransport leaves this at zero — unbounded — so a
// backend that accepted the connection and then stopped responding would hold
// the request open indefinitely, and the server-side timeouts do not help
// because the gateway is the client here.
//
// 25s sits above the slowest legitimate call (chart services use a 10s httpx
// timeout, the finnhub retry adds a second) and below nginx's 30s
// proxy_read_timeout, so the gateway reports a logged 502 rather than letting
// nginx return an opaque 504.
//
// Streaming is unaffected: this bounds time-to-response-headers only, and
// FastAPI's StreamingResponse emits headers before consuming the generator, so
// /api/chat still streams for as long as it needs.
const responseHeaderTimeout = 25 * time.Second

// newProxyTransport clones the standard transport — keeping its dial, TLS and
// idle-connection defaults — and adds the missing response-header bound.
func newProxyTransport() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.ResponseHeaderTimeout = responseHeaderTimeout
	// The default of 2 is sized for a general-purpose client; this transport
	// talks to exactly one upstream, so a larger pool avoids needless
	// reconnects under concurrent load.
	t.MaxIdleConnsPerHost = 32
	return t
}

// NewBacktestProxy builds a simple reverse proxy to the backtest service with
// no caching or quota tracking.
func NewBacktestProxy(target *url.URL) *httputil.ReverseProxy {
	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.Transport = newProxyTransport()
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		slog.Error("backtest proxy error", "path", r.URL.Path, "error", err)
		WriteJSONError(w, http.StatusBadGateway, "backtest service unavailable")
	}
	return proxy
}

// NewProxy builds a reverse proxy targeting upstream that captures successful
// responses for caching, and returns the quota reservation when the upstream
// cannot be reached at all.
func NewProxy(target *url.URL, db *Store) *httputil.ReverseProxy {
	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.Transport = newProxyTransport()

	proxy.ModifyResponse = func(resp *http.Response) error {
		if resp.StatusCode != http.StatusOK {
			return nil
		}

		ctx := resp.Request.Context()
		rule, ok := routeRuleFromCtx(ctx)
		if !ok {
			return nil
		}

		// Quota is not incremented here: the slot was already reserved in
		// HandleAPI before the request was proxied. Counting again would
		// double-charge every successful call.

		// Cache the response body for eligible GET requests.
		if rule.CacheTTL > 0 && resp.Request.Method == http.MethodGet {
			body, err := io.ReadAll(resp.Body)
			if err != nil {
				return err
			}
			resp.Body = io.NopCloser(bytes.NewReader(body))

			path := resp.Request.URL.Path
			query := resp.Request.URL.RawQuery
			if err := db.SetCache(ctx, path, query, string(body), rule.CacheTTL); err != nil {
				slog.Warn("cache write error", "path", path, "error", err)
			}
		}

		return nil
	}

	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		slog.Error("proxy error", "path", r.URL.Path, "error", err)

		// The backend was never reached, so the external API was not called and
		// the reservation made in HandleAPI was never spent. Give it back —
		// otherwise an outage would silently burn through the day's quota.
		if rule, ok := routeRuleFromCtx(r.Context()); ok && rule.API != "" {
			if q, ok := Quotas[rule.API]; ok {
				if relErr := db.ReleaseQuota(r.Context(), rule.API, q.Window); relErr != nil {
					slog.Warn("quota release failed", "api", rule.API, "error", relErr)
				}
			}
		}

		WriteJSONError(w, http.StatusBadGateway, "upstream unavailable")
	}

	return proxy
}

// --- context helpers (unexported — internal to this package) ---

type ctxKey struct{}

func withRouteRule(ctx context.Context, r RouteRule) context.Context {
	return context.WithValue(ctx, ctxKey{}, r)
}

func routeRuleFromCtx(ctx context.Context) (RouteRule, bool) {
	r, ok := ctx.Value(ctxKey{}).(RouteRule)
	return r, ok
}
