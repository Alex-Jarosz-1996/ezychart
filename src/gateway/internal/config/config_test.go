package config

import (
	"strings"
	"testing"
)

func env(vars map[string]string) func(string) string {
	return func(key string) string { return vars[key] }
}

var validSecret = strings.Repeat("s", minJWTSecretLength)

func TestLoad_Defaults(t *testing.T) {
	cfg, err := Load(env(map[string]string{"JWT_SECRET": validSecret}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.FastAPIURL.String() != defaultFastAPIURL || cfg.BacktestURL.String() != defaultBacktestURL || cfg.RedisURL != defaultRedisURL {
		t.Errorf("cfg = %+v, want the defaults", cfg)
	}
}

func TestLoad_ReadsEveryVariable(t *testing.T) {
	cfg, err := Load(env(map[string]string{
		"JWT_SECRET":   validSecret,
		"FASTAPI_URL":  "http://backend:8000",
		"BACKTEST_URL": "http://backtest:8090",
		"REDIS_URL":    "redis://:pw@redis:6379",
	}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.FastAPIURL.Host != "backend:8000" || cfg.BacktestURL.Host != "backtest:8090" || cfg.RedisURL != "redis://:pw@redis:6379" {
		t.Errorf("cfg = %+v", cfg)
	}
}

func TestLoad_Rejects(t *testing.T) {
	tests := []struct {
		name string
		vars map[string]string
		want string
	}{
		{"missing secret", map[string]string{}, "JWT_SECRET"},
		{"short secret", map[string]string{"JWT_SECRET": validSecret[1:]}, "JWT_SECRET"},
		{"FastAPI URL without scheme", map[string]string{"JWT_SECRET": validSecret, "FASTAPI_URL": "backend:8000"}, "FASTAPI_URL"},
		{"backtest URL not http", map[string]string{"JWT_SECRET": validSecret, "BACKTEST_URL": "ftp://backtest"}, "BACKTEST_URL"},
		{"unparseable URL", map[string]string{"JWT_SECRET": validSecret, "FASTAPI_URL": "http://[::1"}, "FASTAPI_URL"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			_, err := Load(env(tt.vars))
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("err = %v, want one naming %s", err, tt.want)
			}
		})
	}
}
