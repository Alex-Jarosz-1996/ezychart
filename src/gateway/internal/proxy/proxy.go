// Package proxy forwards requests to the FastAPI backend and the backtest
// service.
package proxy

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"time"

	"gateway/internal/cache"
	"gateway/internal/httpjson"
	"gateway/internal/models"
	"gateway/internal/quota"
)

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

// maxIdleConnsPerHost replaces the default of 2, which is sized for a
// general-purpose client; each transport talks to exactly one upstream, so a
// larger pool avoids needless reconnects under concurrent load.
const maxIdleConnsPerHost = 32

func newTransport() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.ResponseHeaderTimeout = responseHeaderTimeout
	t.MaxIdleConnsPerHost = maxIdleConnsPerHost
	return t
}

// NewBacktest builds a plain reverse proxy to the backtest service: no
// caching or quota tracking.
func NewBacktest(target *url.URL, logger *slog.Logger) *httputil.ReverseProxy {
	p := httputil.NewSingleHostReverseProxy(target)
	p.Transport = newTransport()
	p.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		logger.ErrorContext(r.Context(), "backtest proxy error", "path", r.URL.Path, "error", err)
		httpjson.Error(w, http.StatusBadGateway, "backtest service unavailable")
	}
	return p
}

// NewAPI builds a reverse proxy to the backend that caches successful
// responses, and returns the quota reservation when the upstream cannot be
// reached at all. Both act on the rule attached to the request with WithRule.
func NewAPI(target *url.URL, responses *cache.Cache, quotas *quota.Tracker, logger *slog.Logger) *httputil.ReverseProxy {
	p := httputil.NewSingleHostReverseProxy(target)
	p.Transport = newTransport()

	p.ModifyResponse = func(resp *http.Response) error {
		ctx := resp.Request.Context()
		rule, ok := ruleFrom(ctx)
		if !ok || resp.StatusCode != http.StatusOK || rule.CacheTTL <= 0 || resp.Request.Method != http.MethodGet {
			return nil
		}

		// Quota is not counted here: the slot was reserved before the request
		// was proxied. Counting again would double-charge every successful call.
		body, err := io.ReadAll(resp.Body)
		if err != nil {
			return err
		}
		resp.Body = io.NopCloser(bytes.NewReader(body))

		path, query := resp.Request.URL.Path, resp.Request.URL.RawQuery
		if err := responses.Set(ctx, path, query, string(body), rule.CacheTTL); err != nil {
			logger.WarnContext(ctx, "cache write error", "path", path, "error", err)
		}
		return nil
	}

	p.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		ctx := r.Context()
		logger.ErrorContext(ctx, "proxy error", "path", r.URL.Path, "error", err)

		// The backend was never reached, so the external API was not called and
		// the reservation was never spent. Give it back — otherwise an outage
		// would silently burn through the day's quota.
		if rule, ok := ruleFrom(ctx); ok && rule.API != "" {
			if b, ok := quota.Budgets[rule.API]; ok {
				if relErr := quotas.Release(ctx, rule.API, b.Window); relErr != nil {
					logger.WarnContext(ctx, "quota release failed", "api", rule.API, "error", relErr)
				}
			}
		}
		httpjson.Error(w, http.StatusBadGateway, "upstream unavailable")
	}

	return p
}

type ruleKey struct{}

// WithRule attaches the request's route rule for the proxy's hooks:
// ModifyResponse uses it to decide what to cache, and ErrorHandler to release
// the reservation when the upstream turns out to be unreachable.
func WithRule(ctx context.Context, rule models.RouteRule) context.Context {
	return context.WithValue(ctx, ruleKey{}, rule)
}

func ruleFrom(ctx context.Context) (models.RouteRule, bool) {
	rule, ok := ctx.Value(ruleKey{}).(models.RouteRule)
	return rule, ok
}
