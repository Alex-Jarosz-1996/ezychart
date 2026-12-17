// Package cache stores upstream responses in Redis.
package cache

import (
	"context"
	"errors"
	"time"

	"github.com/redis/go-redis/v9"
)

// Cache holds response bodies keyed by request path and query.
type Cache struct {
	rdb *redis.Client
}

func New(rdb *redis.Client) *Cache {
	return &Cache{rdb: rdb}
}

// Key returns the Redis key for a cached API response.
func Key(path, query string) string {
	if query != "" {
		return "cache:" + path + "?" + query
	}
	return "cache:" + path
}

// Get returns the cached body. A miss is ("", false, nil).
func (c *Cache) Get(ctx context.Context, path, query string) (string, bool, error) {
	val, err := c.rdb.Get(ctx, Key(path, query)).Result()
	if errors.Is(err, redis.Nil) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return val, true, nil
}

// Set stores a response body for ttl.
func (c *Cache) Set(ctx context.Context, path, query, body string, ttl time.Duration) error {
	return c.rdb.Set(ctx, Key(path, query), body, ttl).Err()
}
