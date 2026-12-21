package middleware

import (
	"log/slog"
	"net/http"
	"time"
)

// ExtendWriteDeadline gives a route longer than the server's WriteTimeout to
// finish its response. The server-wide timeout must stay short to bound
// ordinary requests, but it caps the whole response, which for a streamed
// answer is the whole conversation.
func ExtendWriteDeadline(logger *slog.Logger, timeout time.Duration, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := http.NewResponseController(w).SetWriteDeadline(time.Now().Add(timeout)); err != nil {
			// The stream still works; it is just cut at the server's WriteTimeout.
			logger.WarnContext(r.Context(), "could not extend write deadline", "error", err)
		}
		next.ServeHTTP(w, r)
	})
}
