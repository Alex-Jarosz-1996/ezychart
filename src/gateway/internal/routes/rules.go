package routes

import (
	"strings"
	"time"

	"gateway/internal/models"
)

// rules maps path prefixes to their RouteRule. Evaluated in order, so more
// specific prefixes must appear before shorter ones. Read-only.
var rules = []struct {
	prefix string
	rule   models.RouteRule
}{
	{"/api/chart/eod-candle/", models.RouteRule{API: "fmp", CacheTTL: 24 * time.Hour}},
	{"/api/chart/eod/", models.RouteRule{API: "fmp", CacheTTL: 24 * time.Hour}},
	{"/api/chart/intraday/", models.RouteRule{API: "stockdata", CacheTTL: 5 * time.Minute}},
	{"/api/options/", models.RouteRule{API: "massive", CacheTTL: 5 * time.Minute}},
	{"/api/quote/", models.RouteRule{API: "finnhub", CacheTTL: 15 * time.Minute}},
	{"/api/financials/", models.RouteRule{API: "finnhub", CacheTTL: 15 * time.Minute}},
	{"/api/backtest/", models.RouteRule{}}, // Backtest: pure compute, no quota, no cache
	{"/api/chat", models.RouteRule{}},      // AI chat: no quota tracked, no cache (responses are dynamic)
	{"/api/auth/", models.RouteRule{}},     // Auth: no quota, no cache
}

// RuleFor returns the RouteRule for the given request path, and whether a
// matching rule was found.
func RuleFor(path string) (models.RouteRule, bool) {
	for _, entry := range rules {
		if strings.HasPrefix(path, entry.prefix) {
			return entry.rule, true
		}
	}
	return models.RouteRule{}, false
}
