package config

import (
	"strings"
	"testing"
)

func env(vars map[string]string) func(string) string {
	return func(key string) string { return vars[key] }
}

func TestLoad(t *testing.T) {
	validSecret := strings.Repeat("s", minJWTSecretLength)

	t.Run("defaults port and Redis", func(t *testing.T) {
		cfg, err := Load(env(map[string]string{"JWT_SECRET": validSecret}))
		if err != nil {
			t.Fatalf("Load: %v", err)
		}
		want := Config{Port: defaultPort, JWTSecret: []byte(validSecret), RedisURL: defaultRedisURL}
		if cfg.Port != want.Port || string(cfg.JWTSecret) != validSecret || cfg.RedisURL != want.RedisURL {
			t.Errorf("cfg = %+v, want %+v", cfg, want)
		}
	})

	t.Run("reads every variable", func(t *testing.T) {
		cfg, err := Load(env(map[string]string{"PORT": "9000", "JWT_SECRET": validSecret, "REDIS_URL": "redis://r:6379"}))
		if err != nil {
			t.Fatalf("Load: %v", err)
		}
		if cfg.Port != "9000" || cfg.RedisURL != "redis://r:6379" {
			t.Errorf("cfg = %+v", cfg)
		}
	})

	for name, secret := range map[string]string{"missing secret": "", "short secret": validSecret[1:]} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			_, err := Load(env(map[string]string{"JWT_SECRET": secret}))
			if err == nil || !strings.Contains(err.Error(), "JWT_SECRET") {
				t.Fatalf("err = %v, want one naming JWT_SECRET", err)
			}
		})
	}
}
