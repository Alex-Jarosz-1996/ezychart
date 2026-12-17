package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"backtest/strategies"

	"github.com/golang-jwt/jwt/v5"
	"github.com/redis/go-redis/v9"
)

// Server timeouts. This service does not stream, so every phase of a request
// can be bounded — unlike the gateway, which must leave WriteTimeout unset for
// SSE. ReadTimeout covers the price array upload (capped at 512 KB by
// MaxBytesReader in handleRun); WriteTimeout sits above nginx's 30s
// proxy_read_timeout so nginx is the one that reports a slow backtest.
const (
	readHeaderTimeout = 10 * time.Second
	readTimeout       = 30 * time.Second
	writeTimeout      = 60 * time.Second
	idleTimeout       = 120 * time.Second
)

// newServer builds the backtest service's HTTP server with its timeout policy.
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

var jwtSecret []byte

const bearerPrefix = "Bearer "

// Request limits. maxBodyBytes comfortably fits maxPricePoints bars.
const (
	maxBodyBytes   = 512 * 1024
	maxPricePoints = 2000
	maxStrategies  = 4
)

func rateLimitMiddleware(limiter *RateLimiter, next http.HandlerFunc) http.HandlerFunc {
	retryAfter := strconv.Itoa(int(backtestRateWindow.Seconds()))
	message := fmt.Sprintf("rate limit exceeded (%d per %s)", backtestRateLimit, backtestRateWindow)

	return func(w http.ResponseWriter, r *http.Request) {
		if !limiter.Allow(r.Context(), clientIP(r)) {
			w.Header().Set("Retry-After", retryAfter)
			jsonError(w, message, http.StatusTooManyRequests)
			return
		}
		next(w, r)
	}
}

func clientIP(r *http.Request) string {
	if ip := r.Header.Get("X-Real-IP"); ip != "" {
		return ip
	}
	if fwd := r.Header.Get("X-Forwarded-For"); fwd != "" {
		if idx := strings.IndexByte(fwd, ','); idx >= 0 {
			return strings.TrimSpace(fwd[:idx])
		}
		return strings.TrimSpace(fwd)
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func main() {
	secret := os.Getenv("JWT_SECRET")
	if secret == "" {
		log.Fatal("JWT_SECRET env var is required")
	}
	jwtSecret = []byte(secret)

	// Rate limiting lives in Redis so the budget is shared across restarts and
	// replicas. Refusing to start without it mirrors the gateway: running with
	// a silently disabled limiter is worse than not starting.
	redisURL := getenv("REDIS_URL", "localhost:6379")
	opt, err := redis.ParseURL(redisURL)
	if err != nil {
		// Not a redis:// URL — treat it as a plain host:port.
		opt = &redis.Options{Addr: redisURL}
	}
	rdb := redis.NewClient(opt)

	pingCtx, cancelPing := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelPing()
	if err := rdb.Ping(pingCtx).Err(); err != nil {
		log.Fatalf("cannot connect to Redis at %s: %v", redisURL, err)
	}
	log.Printf("connected to Redis at %s", redisURL)

	limiter := NewRateLimiter(rdb, backtestRateLimit, backtestRateWindow)

	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	mux.HandleFunc("/api/backtest/run", rateLimitMiddleware(limiter, authMiddleware(handleRun)))

	port := getenv("PORT", "8090")
	srv := newServer(":"+port, mux)

	sigCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		log.Printf("backtest service listening on :%s", port)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatal(err)
		}
	}()

	<-sigCtx.Done()
	log.Println("shutting down backtest service")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("graceful shutdown failed: %v", err)
	}
}

func authMiddleware(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		authHeader := r.Header.Get("Authorization")
		tokenStr, found := strings.CutPrefix(authHeader, bearerPrefix)
		if !found {
			jsonError(w, "missing token", http.StatusUnauthorized)
			return
		}
		_, err := jwt.Parse(tokenStr, func(t *jwt.Token) (any, error) {
			if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
				return nil, jwt.ErrSignatureInvalid
			}
			return jwtSecret, nil
		})
		if err != nil {
			jsonError(w, "invalid token", http.StatusUnauthorized)
			return
		}
		next(w, r)
	}
}

func handleRun(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		jsonError(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
	var req BacktestRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonError(w, "invalid request body", http.StatusBadRequest)
		return
	}
	if len(req.Prices) == 0 {
		jsonError(w, "prices must not be empty", http.StatusBadRequest)
		return
	}
	if len(req.Prices) > maxPricePoints {
		jsonError(w, fmt.Sprintf("too many price points (max %d)", maxPricePoints), http.StatusBadRequest)
		return
	}
	if len(req.Strategies) == 0 {
		jsonError(w, "at least one strategy is required", http.StatusBadRequest)
		return
	}
	if len(req.Strategies) > maxStrategies {
		jsonError(w, fmt.Sprintf("too many strategies (max %d)", maxStrategies), http.StatusBadRequest)
		return
	}
	resolved, err := resolveStrategies(req.Strategies, req.Params)
	if err != nil {
		jsonError(w, err.Error(), http.StatusBadRequest)
		return
	}

	closes := make([]float64, len(req.Prices))
	volumes := make([]float64, len(req.Prices))
	dates := make([]string, len(req.Prices))
	for i, p := range req.Prices {
		closes[i] = p.Close
		volumes[i] = p.Volume
		dates[i] = p.Date
	}

	allTrades := make([][]strategies.Trade, len(resolved))
	for i, s := range resolved {
		allTrades[i] = s.run(closes, volumes)
	}

	resp := BacktestResponse{Results: make(map[string]StrategyResult), BuyAndHoldPct: buyAndHoldPct(closes)}
	if len(resolved) == 1 {
		resp.Results[req.Strategies[0]] = buildResult(allTrades[0], closes, dates)
	} else {
		// Multiple strategies: only trade when ALL are simultaneously in a position.
		resp.Results["combined"] = buildResult(intersectPositions(allTrades, len(closes)), closes, dates)
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func buyAndHoldPct(closes []float64) float64 {
	if len(closes) < 2 || closes[0] == 0 {
		return 0
	}
	return (closes[len(closes)-1]/closes[0] - 1) * 100
}

// intersectPositions builds a combined trade list where a position is held only
// when ALL individual strategies are simultaneously in a position (AND logic).
func intersectPositions(allTrades [][]strategies.Trade, n int) []strategies.Trade {
	if len(allTrades) == 0 {
		return nil
	}

	// Build a per-candle boolean mask for each strategy.
	masks := make([][]bool, len(allTrades))
	for i, trades := range allTrades {
		mask := make([]bool, n)
		for _, t := range trades {
			for j := t.BuyIdx; j <= t.SellIdx; j++ {
				mask[j] = true
			}
		}
		masks[i] = mask
	}

	// A combined position is active on candle i only when every mask is true.
	var result []strategies.Trade
	inPosition := false
	buyIdx := 0

	for i := range n {
		allIn := true
		for _, mask := range masks {
			if !mask[i] {
				allIn = false
				break
			}
		}
		if allIn && !inPosition {
			buyIdx = i
			inPosition = true
		} else if !allIn && inPosition {
			result = append(result, strategies.Trade{BuyIdx: buyIdx, SellIdx: i - 1})
			inPosition = false
		}
	}
	if inPosition {
		result = append(result, strategies.Trade{BuyIdx: buyIdx, SellIdx: n - 1})
	}

	return result
}

func buildResult(rawTrades []strategies.Trade, closes []float64, dates []string) StrategyResult {
	trades := make([]Trade, 0, len(rawTrades))
	signals := make([]Signal, 0, len(rawTrades)*2)
	compoundMultiplier := 1.0

	for _, t := range rawTrades {
		profitPct := (closes[t.SellIdx] - closes[t.BuyIdx]) / closes[t.BuyIdx] * 100
		trades = append(trades, Trade{
			BuyDate:   dates[t.BuyIdx],
			BuyPrice:  closes[t.BuyIdx],
			SellDate:  dates[t.SellIdx],
			SellPrice: closes[t.SellIdx],
			ProfitPct: profitPct,
		})
		signals = append(signals,
			Signal{Date: dates[t.BuyIdx], Type: BuySignal, Price: closes[t.BuyIdx]},
			Signal{Date: dates[t.SellIdx], Type: SellSignal, Price: closes[t.SellIdx]},
		)
		compoundMultiplier *= 1 + profitPct/100
	}

	return StrategyResult{
		Trades:         trades,
		TotalProfitPct: (compoundMultiplier - 1) * 100,
		Signals:        signals,
	}
}

func jsonError(w http.ResponseWriter, msg string, code int) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func getenv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
