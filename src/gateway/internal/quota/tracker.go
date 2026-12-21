// Package quota keeps each external API's request count in Redis, below both
// an app-side front door limit and the provider's real limit.
package quota

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"

	"gateway/internal/models"
)

// Budget is one external API's allowance per Window. Limit is the provider's
// hard ceiling. FrontDoorLimit is set below it, so the gateway stops accepting
// requests for that API before the real quota is exhausted.
type Budget struct {
	Limit          int64
	FrontDoorLimit int64
	Window         time.Duration
}

// Budgets are the free-tier limits for each external API. Read-only.
var Budgets = map[string]Budget{
	"finnhub":   {Limit: 30, FrontDoorLimit: 25, Window: time.Second},
	"fmp":       {Limit: 250, FrontDoorLimit: 200, Window: 24 * time.Hour},
	"stockdata": {Limit: 100, FrontDoorLimit: 80, Window: 24 * time.Hour},
	"massive":   {Limit: 5, FrontDoorLimit: 4, Window: time.Minute},
}

// Ceiling names which limit rejected a reservation.
type Ceiling int

// The values match the deniedBy code returned by reserveScript.
const (
	NotDenied Ceiling = iota
	FrontDoor
	Real
)

// Decision is the outcome of a reservation attempt.
type Decision struct {
	Allowed       bool
	FrontDoorUsed int64
	RealUsed      int64
	DeniedBy      Ceiling
}

// Tracker reads and reserves quota in Redis.
type Tracker struct {
	rdb *redis.Client
}

func NewTracker(rdb *redis.Client) *Tracker {
	return &Tracker{rdb: rdb}
}

// Key returns the Redis key for an API's real quota counter in the current window.
func Key(api string, window time.Duration) string {
	return windowKey("quota", api, window)
}

// FrontDoorKey returns the Redis key for an API's front door counter in the
// current window.
func FrontDoorKey(api string, window time.Duration) string {
	return windowKey("quotafd", api, window)
}

func windowKey(prefix, api string, window time.Duration) string {
	return prefix + ":" + api + ":" + time.Now().UTC().Format(windowLayout(window))
}

// windowLayout is the timestamp granularity that makes every request in the
// same window share one key.
func windowLayout(window time.Duration) string {
	switch {
	case window >= 24*time.Hour:
		return "2006-01-02"
	case window >= time.Minute:
		return "2006-01-02T15:04"
	default:
		return "2006-01-02T15:04:05"
	}
}

// Used returns the real quota usage for an API.
func (t *Tracker) Used(ctx context.Context, api string, window time.Duration) (int64, error) {
	return t.count(ctx, Key(api, window))
}

// FrontDoorUsed returns the front door usage for an API.
func (t *Tracker) FrontDoorUsed(ctx context.Context, api string, window time.Duration) (int64, error) {
	return t.count(ctx, FrontDoorKey(api, window))
}

func (t *Tracker) count(ctx context.Context, key string) (int64, error) {
	val, err := t.rdb.Get(ctx, key).Int64()
	if errors.Is(err, redis.Nil) {
		return 0, nil
	}
	return val, err
}

// reserveScript checks both limits and, only if there is headroom, consumes
// one unit from each counter.
//
// Redis executes Lua single-threaded, so nothing can interleave between the
// read and the increment. That indivisibility is the whole point: checking and
// consuming as two separate round trips lets every concurrent request read the
// same pre-increment count, conclude there is room, and collectively blow
// through the provider's ceiling.
//
//	KEYS[1] front door counter   KEYS[2] real counter
//	ARGV[1] front door limit     ARGV[2] real limit     ARGV[3] ttl seconds
//
// Returns {allowed, frontDoorUsed, realUsed, deniedBy} where deniedBy is
// 0 (not denied), 1 (front door) or 2 (real limit).
var reserveScript = redis.NewScript(`
local fdLimit   = tonumber(ARGV[1])
local realLimit = tonumber(ARGV[2])
local ttl       = tonumber(ARGV[3])

local fd   = tonumber(redis.call('GET', KEYS[1]) or '0')
local real = tonumber(redis.call('GET', KEYS[2]) or '0')

if fdLimit > 0 and fd >= fdLimit then
  return {0, fd, real, 1}
end
if real >= realLimit then
  return {0, fd, real, 2}
end

fd = redis.call('INCR', KEYS[1])
if fd == 1 then redis.call('EXPIRE', KEYS[1], ttl) end

real = redis.call('INCR', KEYS[2])
if real == 1 then redis.call('EXPIRE', KEYS[2], ttl) end

return {1, fd, real, 0}
`)

// releaseScript gives back a reservation, refusing to drive a counter negative
// if its window rolled over in the meantime.
var releaseScript = redis.NewScript(`
for i = 1, #KEYS do
  local v = tonumber(redis.call('GET', KEYS[i]) or '0')
  if v > 0 then redis.call('DECR', KEYS[i]) end
end
return 1
`)

// ttl adds a buffer to the window so a counter cannot expire mid-window
// through clock skew.
func ttl(window time.Duration) int64 {
	return max(int64((window + window/10).Seconds()), 1)
}

// Reserve atomically verifies both limits and consumes one unit from each
// counter when the request is allowed to proceed.
func (t *Tracker) Reserve(ctx context.Context, api string, b Budget) (Decision, error) {
	res, err := reserveScript.Run(ctx, t.rdb, keys(api, b.Window),
		b.FrontDoorLimit, b.Limit, ttl(b.Window)).Int64Slice()
	if err != nil {
		return Decision{}, err
	}
	if len(res) != 4 {
		return Decision{}, fmt.Errorf("quota script returned %d values, want 4", len(res))
	}
	return Decision{
		Allowed:       res[0] == 1,
		FrontDoorUsed: res[1],
		RealUsed:      res[2],
		DeniedBy:      Ceiling(res[3]),
	}, nil
}

// Release returns a reservation that was never spent: the upstream could not
// be reached at all, so the external API was definitely not called. Best
// effort: a leaked reservation only makes the gateway more conservative, which
// is the safe direction to fail.
func (t *Tracker) Release(ctx context.Context, api string, window time.Duration) error {
	return releaseScript.Run(ctx, t.rdb, keys(api, window)).Err()
}

// keys returns the front door and real counters in the KEYS order both
// scripts expect.
func keys(api string, window time.Duration) []string {
	return []string{FrontDoorKey(api, window), Key(api, window)}
}

// Status returns usage for every tracked API.
func (t *Tracker) Status(ctx context.Context) (map[string]models.QuotaStatus, error) {
	result := make(map[string]models.QuotaStatus, len(Budgets))
	for api, b := range Budgets {
		used, err := t.Used(ctx, api, b.Window)
		if err != nil {
			return nil, fmt.Errorf("reading %s quota: %w", api, err)
		}
		frontDoorUsed, err := t.FrontDoorUsed(ctx, api, b.Window)
		if err != nil {
			return nil, fmt.Errorf("reading %s front door quota: %w", api, err)
		}
		result[api] = models.QuotaStatus{
			FrontDoorLimit: b.FrontDoorLimit,
			FrontDoorUsed:  frontDoorUsed,
			Limit:          b.Limit,
			Used:           used,
			Window:         b.Window.String(),
		}
	}
	return result, nil
}
