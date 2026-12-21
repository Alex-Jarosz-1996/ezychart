// Command gateway fronts the FastAPI backend and the backtest service: it
// authenticates requests, caches responses and enforces API quotas.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/redis/go-redis/v9"

	"gateway/internal/cache"
	"gateway/internal/config"
	"gateway/internal/middleware"
	"gateway/internal/proxy"
	"gateway/internal/quota"
	"gateway/internal/routes"
)

const listenAddr = ":8080"

// Server timeouts. ReadHeaderTimeout and IdleTimeout are the slow-loris
// defence. WriteTimeout bounds every response at 60s, above nginx's 30s
// proxy_read_timeout so nginx is the one that reports a slow request; the chat
// route extends its own deadline so its SSE stream is not cut off.
const (
	readHeaderTimeout = 10 * time.Second
	readTimeout       = 30 * time.Second
	writeTimeout      = 60 * time.Second
	idleTimeout       = 120 * time.Second

	redisPingTimeout = 5 * time.Second
	shutdownTimeout  = 10 * time.Second
)

func main() {
	logger := slog.New(middleware.WithRequestID(slog.NewJSONHandler(os.Stdout, nil)))
	if err := run(logger); err != nil {
		logger.Error("gateway stopped", "error", err)
		os.Exit(1)
	}
}

func run(logger *slog.Logger) error {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}

	rdb, err := connectRedis(cfg.RedisURL)
	if err != nil {
		return err
	}
	defer rdb.Close()
	logger.Info("connected to Redis")

	responses := cache.New(rdb)
	quotas := quota.NewTracker(rdb)
	gw := routes.NewGateway(
		responses,
		quotas,
		proxy.NewAPI(cfg.FastAPIURL, responses, quotas, logger),
		proxy.NewBacktest(cfg.BacktestURL, logger),
		logger,
	)
	srv := newServer(listenAddr, middleware.AccessLog(logger, routes.NewMux(gw, cfg.JWTSecret, logger)))

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	serveErr := make(chan error, 1)
	go func() {
		logger.Info("gateway listening", "addr", listenAddr,
			"fastapi", cfg.FastAPIURL.String(), "backtest", cfg.BacktestURL.String())
		serveErr <- srv.ListenAndServe()
	}()

	select {
	case err := <-serveErr:
		return fmt.Errorf("serving: %w", err)
	case <-ctx.Done():
	}

	logger.Info("shutting down gateway")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return fmt.Errorf("graceful shutdown: %w", err)
	}
	if err := <-serveErr; !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("serving: %w", err)
	}
	return nil
}

// connectRedis accepts a redis:// URL or a plain host:port, and refuses to
// return until Redis answers: running with silently disabled quotas is worse
// than not starting.
func connectRedis(redisURL string) (*redis.Client, error) {
	opt, err := redis.ParseURL(redisURL)
	if err != nil {
		opt = &redis.Options{Addr: redisURL}
	}
	rdb := redis.NewClient(opt)

	ctx, cancel := context.WithTimeout(context.Background(), redisPingTimeout)
	defer cancel()
	if err := rdb.Ping(ctx).Err(); err != nil {
		return nil, errors.Join(fmt.Errorf("connecting to Redis: %w", err), rdb.Close())
	}
	return rdb, nil
}

// newServer builds the HTTP server with its timeout policy.
func newServer(addr string, handler http.Handler) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: readHeaderTimeout,
		ReadTimeout:       readTimeout,
		WriteTimeout:      writeTimeout,
		IdleTimeout:       idleTimeout,
	}
}
