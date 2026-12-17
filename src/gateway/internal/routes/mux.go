package routes

import (
	"log/slog"
	"net/http"
	"strings"
	"time"

	"gateway/internal/middleware"
)

const chatPath = "/api/chat"

// chatWriteTimeout replaces the server's WriteTimeout for chat, whose SSE
// answer can outlast it. nginx's 60s proxy_read_timeout on /api/chat is an
// idle timeout, so it does not bound a stream that keeps sending.
const chatWriteTimeout = 5 * time.Minute

// publicAPIPrefixes are the only /api/ paths reachable without a valid JWT.
// Login has to stay open — it is how a token is obtained in the first place.
var publicAPIPrefixes = []string{"/api/auth/"}

// NewMux wires the gateway's routes, including which require authentication.
func NewMux(gw *Gateway, jwtSecret []byte, logger *slog.Logger) *http.ServeMux {
	api := requireAuth(jwtSecret, logger, http.HandlerFunc(gw.HandleAPI))

	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	mux.Handle("/api/quota/status", middleware.RequireSession(jwtSecret, logger, http.HandlerFunc(gw.HandleQuotaStatus)))
	mux.Handle(chatPath, middleware.ExtendWriteDeadline(logger, chatWriteTimeout, api))
	mux.Handle("/api/", api)
	return mux
}

// requireAuth enforces authentication in front of the gateway's own cache
// lookup. This cannot be left to FastAPI: a cache hit is served by the gateway
// and never reaches the backend, so the backend's auth dependency would not run
// and cached responses would be readable by anyone.
//
// CORS preflight is exempt because browsers never attach credentials to an
// OPTIONS preflight. OPTIONS is not cacheable here (the cache is GET-only), so
// letting it through exposes no data.
func requireAuth(jwtSecret []byte, logger *slog.Logger, next http.Handler) http.Handler {
	authed := middleware.RequireSession(jwtSecret, logger, next)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions || isPublicAPIPath(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		authed.ServeHTTP(w, r)
	})
}

func isPublicAPIPath(path string) bool {
	for _, prefix := range publicAPIPrefixes {
		if strings.HasPrefix(path, prefix) {
			return true
		}
	}
	return false
}
