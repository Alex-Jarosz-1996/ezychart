package core

import (
	"context"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"
)

// Store holds the Redis client used for both response caching and quota tracking.
type Store struct {
	rdb *redis.Client
}

// NewStore creates a Store connected to the Redis instance at the given URL.
// Accepts full redis:// URLs (including password) or plain host:port addresses.
func NewStore(redisURL string) *Store {
	opt, err := redis.ParseURL(redisURL)
	if err != nil {
		opt = &redis.Options{Addr: redisURL}
	}
	return &Store{rdb: redis.NewClient(opt)}
}

// Ping checks the Redis connection. Used for startup health checks.
func (s *Store) Ping(ctx context.Context) error {
	return s.rdb.Ping(ctx).Err()
}

// --- Response cache ---

// CacheKey returns the Redis key for a cached API response.
func CacheKey(path, query string) string {
	if query != "" {
		return "cache:" + path + "?" + query
	}
	return "cache:" + path
}

// GetCache returns the cached response body for the given path and query.
// Returns ("", false, nil) on a cache miss.
func (s *Store) GetCache(ctx context.Context, path, query string) (string, bool, error) {
	val, err := s.rdb.Get(ctx, CacheKey(path, query)).Result()
	if err == redis.Nil {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return val, true, nil
}

// SetCache stores a response body in Redis with the given TTL.
func (s *Store) SetCache(ctx context.Context, path, query, body string, ttl time.Duration) error {
	return s.rdb.Set(ctx, CacheKey(path, query), body, ttl).Err()
}

// --- Quota tracking (shared internals) ---

// buildQuotaKey constructs a Redis key scoped to a time window.
// prefix distinguishes real quota keys ("quota") from front door keys ("quotafd").
func buildQuotaKey(prefix, api string, window time.Duration) string {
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

func (s *Store) checkQuotaByKey(ctx context.Context, key string) (int64, error) {
	val, err := s.rdb.Get(ctx, key).Int64()
	if err == redis.Nil {
		return 0, nil
	}
	return val, err
}

func (s *Store) incrQuotaByKey(ctx context.Context, key string, window time.Duration) (int64, error) {
	count, err := s.rdb.Incr(ctx, key).Result()
	if err != nil {
		return 0, err
	}
	// Set expiry only on first increment. A small buffer prevents the key from
	// expiring mid-window due to clock skew.
	if count == 1 {
		s.rdb.Expire(ctx, key, window+window/10)
	}
	return count, nil
}

// --- Real API quota (tracks against the provider's hard limit) ---

// QuotaKey returns the Redis key for an API's real quota counter.
func QuotaKey(api string, window time.Duration) string {
	return buildQuotaKey("quota", api, window)
}

// CheckQuota returns the current real quota usage for an API.
func (s *Store) CheckQuota(ctx context.Context, api string, window time.Duration) (int64, error) {
	return s.checkQuotaByKey(ctx, QuotaKey(api, window))
}

// IncrQuota increments the real quota counter and returns the new count.
func (s *Store) IncrQuota(ctx context.Context, api string, window time.Duration) (int64, error) {
	return s.incrQuotaByKey(ctx, QuotaKey(api, window), window)
}

// --- Front door quota (app-side limit, below the real API limit) ---

// FrontDoorQuotaKey returns the Redis key for an API's front door quota counter.
func FrontDoorQuotaKey(api string, window time.Duration) string {
	return buildQuotaKey("quotafd", api, window)
}

// CheckFrontDoorQuota returns the current front door quota usage for an API.
func (s *Store) CheckFrontDoorQuota(ctx context.Context, api string, window time.Duration) (int64, error) {
	return s.checkQuotaByKey(ctx, FrontDoorQuotaKey(api, window))
}

// IncrFrontDoorQuota increments the front door quota counter and returns the new count.
func (s *Store) IncrFrontDoorQuota(ctx context.Context, api string, window time.Duration) (int64, error) {
	return s.incrQuotaByKey(ctx, FrontDoorQuotaKey(api, window), window)
}

// --- Atomic reservation ---

// QuotaLimit names which ceiling rejected a reservation.
type QuotaLimit int

// The values match the deniedBy code returned by reserveQuotaScript.
const (
	NotDenied QuotaLimit = iota
	FrontDoorLimit
	RealLimit
)

// QuotaDecision is the outcome of a reservation attempt.
type QuotaDecision struct {
	Allowed       bool
	FrontDoorUsed int64
	RealUsed      int64
	DeniedBy      QuotaLimit
}

// reserveQuotaScript checks both limits and, only if there is headroom,
// consumes one unit from each counter.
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
var reserveQuotaScript = redis.NewScript(`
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

// releaseQuotaScript gives back a reservation, refusing to drive a counter
// negative if its window rolled over in the meantime.
var releaseQuotaScript = redis.NewScript(`
for i = 1, #KEYS do
  local v = tonumber(redis.call('GET', KEYS[i]) or '0')
  if v > 0 then redis.call('DECR', KEYS[i]) end
end
return 1
`)

// quotaTTL matches the buffer used by incrQuotaByKey so a counter cannot expire
// mid-window through clock skew.
func quotaTTL(window time.Duration) int64 {
	ttl := int64((window + window/10).Seconds())
	if ttl < 1 {
		ttl = 1
	}
	return ttl
}

// ReserveQuota atomically verifies both limits and consumes one unit from each
// counter when the request is allowed to proceed.
func (s *Store) ReserveQuota(ctx context.Context, api string, q ApiQuota) (QuotaDecision, error) {
	res, err := reserveQuotaScript.Run(ctx, s.rdb, quotaKeys(api, q.Window),
		q.FrontDoorLimit, q.Limit, quotaTTL(q.Window)).Int64Slice()
	if err != nil {
		return QuotaDecision{}, err
	}
	if len(res) != 4 {
		return QuotaDecision{}, fmt.Errorf("quota script returned %d values, want 4", len(res))
	}

	return QuotaDecision{
		Allowed:       res[0] == 1,
		FrontDoorUsed: res[1],
		RealUsed:      res[2],
		DeniedBy:      QuotaLimit(res[3]),
	}, nil
}

// ReleaseQuota returns a reservation that was never spent — used when the
// upstream could not be reached at all, so the external API was definitely not
// called. Best effort: a leaked reservation only makes the gateway more
// conservative, which is the safe direction to fail.
func (s *Store) ReleaseQuota(ctx context.Context, api string, window time.Duration) error {
	return releaseQuotaScript.Run(ctx, s.rdb, quotaKeys(api, window)).Err()
}

// quotaKeys returns the front door and real counters in the KEYS order both
// quota scripts expect.
func quotaKeys(api string, window time.Duration) []string {
	return []string{FrontDoorQuotaKey(api, window), QuotaKey(api, window)}
}

// --- Status ---

// AllQuotaStatus returns usage for every tracked API including both front door
// and real quota counters.
func (s *Store) AllQuotaStatus(ctx context.Context) map[string]map[string]any {
	result := make(map[string]map[string]any, len(Quotas))
	for api, q := range Quotas {
		realUsed, _ := s.CheckQuota(ctx, api, q.Window)
		fdUsed, _ := s.CheckFrontDoorQuota(ctx, api, q.Window)
		result[api] = map[string]any{
			"used":           realUsed,
			"limit":          q.Limit,
			"frontDoorUsed":  fdUsed,
			"frontDoorLimit": q.FrontDoorLimit,
			"window":         q.Window.String(),
		}
	}
	return result
}
