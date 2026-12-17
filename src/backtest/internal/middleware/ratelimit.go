package middleware

import (
	"context"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"time"

	"github.com/redis/go-redis/v9"
)

// Backtest budget per client IP.
const (
	RateLimit  = 10
	RateWindow = time.Minute
)

// allowScript increments a caller's counter and reports whether they are still
// within budget, as one indivisible step.
//
// Reading the count and incrementing it in separate round trips would let
// concurrent requests all observe the same pre-increment value and pass
// together — the same race the gateway's quota reservation had. Redis runs Lua
// single-threaded, so nothing can interleave here.
//
// The TTL is set on the first increment only. Refreshing it on every request
// would slide the window forward indefinitely, so a caller sending steady
// traffic would never get a reset.
//
//	KEYS[1] per-IP counter
//	ARGV[1] limit          ARGV[2] window in seconds
var allowScript = redis.NewScript(`
local n = redis.call('INCR', KEYS[1])
if n == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[2])
end
if n > tonumber(ARGV[1]) then
  return 0
end
return 1
`)

// RateLimiter enforces a per-IP request budget in Redis, shared by every
// instance of the service.
//
// This replaced a process-local map, which had two problems: the budget reset
// on every deploy, and a second replica would have silently doubled the
// effective limit because each process counted separately.
type RateLimiter struct {
	rdb    *redis.Client
	limit  int64
	window time.Duration
	logger *slog.Logger
}

func NewRateLimiter(rdb *redis.Client, limit int64, window time.Duration, logger *slog.Logger) *RateLimiter {
	return &RateLimiter{rdb: rdb, limit: limit, window: window, logger: logger}
}

// Allow reports whether ip may make another request in the current window.
//
// On a Redis error it fails open. Backtesting is pure computation with no
// external API cost behind it, so a Redis outage taking the feature offline
// would be a worse outcome than briefly losing the limit — the same trade the
// gateway makes for quota accounting.
func (l *RateLimiter) Allow(ctx context.Context, ip string) bool {
	allowed, err := allowScript.Run(
		ctx, l.rdb, []string{rateKey(ip)}, l.limit, int64(l.window.Seconds()),
	).Int64()
	if err != nil {
		l.logger.WarnContext(ctx, "rate limit check failed, allowing request", "ip", ip, "error", err)
		return true
	}
	return allowed == 1
}

func rateKey(ip string) string {
	return "btrate:" + ip
}

// allower decides whether a client may make another request.
type allower interface {
	Allow(ctx context.Context, ip string) bool
}

// RateLimitByIP rejects a client's requests with 429 once it exceeds limiter's
// budget.
func RateLimitByIP(limiter allower, next http.Handler) http.Handler {
	retryAfter := strconv.Itoa(int(RateWindow.Seconds()))
	message := fmt.Sprintf("rate limit exceeded (%d per %s)", RateLimit, RateWindow)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !limiter.Allow(r.Context(), ClientIP(r)) {
			w.Header().Set("Retry-After", retryAfter)
			WriteJSONError(w, message, http.StatusTooManyRequests)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// ClientIP is the caller's address. Only X-Real-IP is trusted: nginx sets it
// from the connection, overwriting anything the client sent. X-Forwarded-For
// is client-controlled, so honouring it would let a caller pick a fresh IP,
// and a fresh budget, on every request.
func ClientIP(r *http.Request) string {
	if ip := r.Header.Get("X-Real-IP"); ip != "" {
		return ip
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}
