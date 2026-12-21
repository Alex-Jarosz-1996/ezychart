// Package routes holds the gateway's HTTP handlers and its routing table.
package routes

import (
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"gateway/internal/cache"
	"gateway/internal/httpjson"
	"gateway/internal/proxy"
	"gateway/internal/quota"
)

const backtestPrefix = "/api/backtest/"

// Gateway checks the Redis cache, enforces API quotas, and proxies requests to
// the FastAPI backend or the backtest service.
type Gateway struct {
	responses *cache.Cache
	quotas    *quota.Tracker
	api       http.Handler
	backtest  http.Handler
	logger    *slog.Logger
}

func NewGateway(responses *cache.Cache, quotas *quota.Tracker, api, backtest http.Handler, logger *slog.Logger) *Gateway {
	return &Gateway{responses: responses, quotas: quotas, api: api, backtest: backtest, logger: logger}
}

// HandleAPI is the entry point for every /api/* request except
// /api/quota/status.
func (g *Gateway) HandleAPI(w http.ResponseWriter, r *http.Request) {
	// Backtest requests bypass quota and cache.
	if strings.HasPrefix(r.URL.Path, backtestPrefix) {
		g.backtest.ServeHTTP(w, r)
		return
	}

	rule, hasRule := RuleFor(r.URL.Path)
	if !hasRule {
		g.api.ServeHTTP(w, r)
		return
	}

	ctx := r.Context()
	if rule.CacheTTL > 0 && r.Method == http.MethodGet && g.serveCached(w, r) {
		return
	}

	// The slot is claimed before the upstream call rather than counted after a
	// successful one. Checking and consuming in a single atomic step is what
	// makes the limit hold under concurrency; counting afterwards let every
	// in-flight request read the same pre-increment total and proceed.
	//
	// The trade-off is that a request which fails upstream still consumes its
	// reservation. That errs towards under-using the provider's quota, which is
	// the safe direction — the reservation is given back only when the upstream
	// was demonstrably never reached (see proxy.NewAPI's ErrorHandler).
	if b, ok := quota.Budgets[rule.API]; ok {
		decision, err := g.quotas.Reserve(ctx, rule.API, b)
		switch {
		case err != nil:
			// Fail open: Redis being unavailable should degrade quota
			// accounting, not take the whole API down.
			g.logger.WarnContext(ctx, "quota reservation failed, allowing request", "api", rule.API, "error", err)
		case !decision.Allowed:
			writeQuotaExhausted(w, rule.API, b, decision)
			return
		}
	}

	g.api.ServeHTTP(w, r.WithContext(proxy.WithRule(ctx, rule)))
}

// serveCached writes the cached response for r, reporting whether there was
// one. A cache that cannot be read is treated as a miss.
func (g *Gateway) serveCached(w http.ResponseWriter, r *http.Request) bool {
	body, hit, err := g.responses.Get(r.Context(), r.URL.Path, r.URL.RawQuery)
	if err != nil {
		g.logger.WarnContext(r.Context(), "cache read failed, treating as a miss", "path", r.URL.Path, "error", err)
		return false
	}
	if !hit {
		return false
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Cache", "HIT")
	// The status line is already sent, so a failed write has no one to tell.
	// The body is JSON our own backend produced, served as application/json.
	_, _ = w.Write([]byte(body)) //nolint:gosec // G705: not HTML, see above

	return true
}

// writeQuotaExhausted renders the 429 for a rejected reservation, reporting
// whichever ceiling was actually hit.
func writeQuotaExhausted(w http.ResponseWriter, api string, b quota.Budget, d quota.Decision) {
	message, used, limit := "quota exhausted", d.RealUsed, b.Limit
	if d.DeniedBy == quota.FrontDoor {
		message, used, limit = "front door quota exhausted", d.FrontDoorUsed, b.FrontDoorLimit
	}

	w.Header().Set("Retry-After", strconv.Itoa(int(b.Window.Seconds())))
	httpjson.Write(w, http.StatusTooManyRequests, map[string]any{
		"error":  message,
		"api":    api,
		"used":   used,
		"limit":  limit,
		"window": b.Window.String(),
	})
}

// HandleQuotaStatus serves GET /api/quota/status from Redis.
func (g *Gateway) HandleQuotaStatus(w http.ResponseWriter, r *http.Request) {
	status, err := g.quotas.Status(r.Context())
	if err != nil {
		g.logger.ErrorContext(r.Context(), "quota status failed", "error", err)
		httpjson.Error(w, http.StatusServiceUnavailable, "quota status unavailable")
		return
	}
	httpjson.Write(w, http.StatusOK, status)
}
