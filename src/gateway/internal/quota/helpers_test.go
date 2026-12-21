package quota

import (
	"context"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
)

func newTestTracker(t *testing.T) (*Tracker, *miniredis.Miniredis) {
	t.Helper()
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	t.Cleanup(func() { _ = rdb.Close() })
	return NewTracker(rdb), mr
}

// IncrQuota and IncrFrontDoorQuota count one request against a single counter,
// so tests can drive the counters independently. Production only ever moves
// both together, through Reserve.
func (t *Tracker) IncrQuota(ctx context.Context, api string, window time.Duration) (int64, error) {
	return t.incr(ctx, Key(api, window), window)
}

func (t *Tracker) IncrFrontDoorQuota(ctx context.Context, api string, window time.Duration) (int64, error) {
	return t.incr(ctx, FrontDoorKey(api, window), window)
}

func (t *Tracker) incr(ctx context.Context, key string, window time.Duration) (int64, error) {
	count, err := t.rdb.Incr(ctx, key).Result()
	if err != nil {
		return 0, err
	}
	if count == 1 {
		if err := t.rdb.Expire(ctx, key, window+window/10).Err(); err != nil {
			return 0, err
		}
	}
	return count, nil
}
