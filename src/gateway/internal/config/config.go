// Package config reads the gateway's settings from the environment once, at
// startup, and refuses to start without the ones it cannot run safely without.
package config

import (
	"fmt"
	"net/url"
)

const (
	defaultFastAPIURL  = "http://localhost:8000"
	defaultBacktestURL = "http://localhost:8090"
	defaultRedisURL    = "localhost:6379"
	// HS256 signs with a 256-bit key; a shorter secret weakens the signature.
	minJWTSecretLength = 32
)

// Config is the validated environment.
type Config struct {
	JWTSecret   []byte
	FastAPIURL  *url.URL
	BacktestURL *url.URL
	RedisURL    string
}

// Load builds a Config from getenv.
func Load(getenv func(string) string) (Config, error) {
	secret := []byte(getenv("JWT_SECRET"))
	if len(secret) < minJWTSecretLength {
		return Config{}, fmt.Errorf("invalid configuration: JWT_SECRET must be at least %d characters", minJWTSecretLength)
	}
	fastAPI, err := upstreamURL("FASTAPI_URL", withDefault(getenv("FASTAPI_URL"), defaultFastAPIURL))
	if err != nil {
		return Config{}, err
	}
	backtest, err := upstreamURL("BACKTEST_URL", withDefault(getenv("BACKTEST_URL"), defaultBacktestURL))
	if err != nil {
		return Config{}, err
	}
	return Config{
		JWTSecret:   secret,
		FastAPIURL:  fastAPI,
		BacktestURL: backtest,
		RedisURL:    withDefault(getenv("REDIS_URL"), defaultRedisURL),
	}, nil
}

// upstreamURL rejects anything that is not an absolute http(s) URL: url.Parse
// accepts "backend:8000" as scheme "backend", which would fail on first use.
func upstreamURL(name, raw string) (*url.URL, error) {
	parsed, err := url.Parse(raw)
	if err != nil {
		return nil, fmt.Errorf("invalid configuration: %s: %w", name, err)
	}
	if (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return nil, fmt.Errorf("invalid configuration: %s must be an absolute http(s) URL, got %q", name, raw)
	}
	return parsed, nil
}

func withDefault(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}
