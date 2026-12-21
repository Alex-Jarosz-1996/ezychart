// Package routes holds the service's HTTP handlers and wires them to their
// middleware.
package routes

import (
	"encoding/json"
	"log/slog"
	"net/http"

	"backtest/internal/middleware"
	"backtest/internal/models"
	"backtest/internal/services/backtest"
)

// maxBodyBytes comfortably fits backtest.MaxPricePoints bars.
const maxBodyBytes = 512 * 1024

// Deps are what the handlers need from main.
type Deps struct {
	Logger    *slog.Logger
	Limiter   *middleware.RateLimiter
	JWTSecret []byte
}

// NewMux returns the service's routes behind access logging.
func NewMux(d Deps) http.Handler {
	run := &runHandler{logger: d.Logger}

	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	mux.Handle("/api/backtest/run",
		middleware.RateLimitByIP(d.Limiter, middleware.RequireSession(d.JWTSecret, d.Logger, run)))
	return middleware.AccessLog(d.Logger, mux)
}

type runHandler struct {
	logger *slog.Logger
}

func (h *runHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		middleware.WriteJSONError(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
	var req models.BacktestRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		middleware.WriteJSONError(w, "invalid request body", http.StatusBadRequest)
		return
	}

	resp, err := backtest.Run(req)
	if err != nil {
		middleware.WriteJSONError(w, err.Error(), http.StatusBadRequest)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(resp); err != nil {
		h.logger.ErrorContext(r.Context(), "writing backtest response", "error", err)
	}
}
