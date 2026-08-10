package main

import (
	"context"
	"log"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	backtestRateLimit  = 10
	backtestRateWindow = time.Minute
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
}

func NewRateLimiter(rdb *redis.Client, limit int64, window time.Duration) *RateLimiter {
	return &RateLimiter{rdb: rdb, limit: limit, window: window}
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
		log.Printf("rate limit check failed for %s, allowing request: %v", ip, err)
		return true
	}
	return allowed == 1
}

func rateKey(ip string) string {
	return "btrate:" + ip
}
