// Package config reads the service's settings from the environment once, at
// startup, and refuses to start without the ones it cannot run safely without.
package config

import "fmt"

const (
	defaultPort     = "8090"
	defaultRedisURL = "localhost:6379"
	// HS256 signs with a 256-bit key; a shorter secret weakens the signature.
	minJWTSecretLength = 32
)

// Config is the validated environment.
type Config struct {
	Port      string
	JWTSecret []byte
	RedisURL  string
}

// Load builds a Config from getenv.
func Load(getenv func(string) string) (Config, error) {
	cfg := Config{
		Port:      getenv("PORT"),
		JWTSecret: []byte(getenv("JWT_SECRET")),
		RedisURL:  getenv("REDIS_URL"),
	}
	if cfg.Port == "" {
		cfg.Port = defaultPort
	}
	if cfg.RedisURL == "" {
		cfg.RedisURL = defaultRedisURL
	}

	if len(cfg.JWTSecret) < minJWTSecretLength {
		return Config{}, fmt.Errorf("invalid configuration: JWT_SECRET must be at least %d characters", minJWTSecretLength)
	}
	return cfg, nil
}
