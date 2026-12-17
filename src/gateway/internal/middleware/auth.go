// Package middleware holds the handlers that run before a route:
// authentication, access logging and per-route write deadlines.
package middleware

import (
	"crypto/subtle"
	"log/slog"
	"net/http"

	"github.com/golang-jwt/jwt/v5"

	"gateway/internal/httpjson"
)

// The session contract the backend issues: the browser holds the token in
// SessionCookie and echoes the token's csrf claim in CSRFHeader on writes.
const (
	SessionCookie = "__Host-ezychart_session"
	CSRFHeader    = "X-CSRF-Token"     //nolint:gosec // G101: a header name, not a credential
	tokenIssuer   = "ezychart-backend" //nolint:gosec // G101: a claim value, not a credential
	tokenAudience = "ezychart"
)

type sessionClaims struct {
	CSRF string `json:"csrf"`
	jwt.RegisteredClaims
}

// RequireSession rejects requests without a valid session cookie, and writes
// whose CSRF header does not match the session. A cross-site page can make the
// browser send the cookie but cannot read the CSRF token, so it cannot forge
// the header.
func RequireSession(secret []byte, logger *slog.Logger, next http.Handler) http.Handler {
	parser := jwt.NewParser(
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithExpirationRequired(),
		jwt.WithIssuer(tokenIssuer),
		jwt.WithAudience(tokenAudience),
		jwt.WithIssuedAt(),
	)
	keyFunc := func(*jwt.Token) (any, error) { return secret, nil }

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cookie, err := r.Cookie(SessionCookie)
		if err != nil {
			httpjson.Error(w, http.StatusUnauthorized, "missing token")
			return
		}
		var claims sessionClaims
		if _, err := parser.ParseWithClaims(cookie.Value, &claims, keyFunc); err != nil || claims.CSRF == "" {
			logger.WarnContext(r.Context(), "invalid session rejected", "path", r.URL.Path)
			httpjson.Error(w, http.StatusUnauthorized, "invalid token")
			return
		}
		if !isSafe(r.Method) && subtle.ConstantTimeCompare([]byte(r.Header.Get(CSRFHeader)), []byte(claims.CSRF)) != 1 {
			logger.WarnContext(r.Context(), "csrf check failed", "path", r.URL.Path)
			httpjson.Error(w, http.StatusForbidden, "csrf token missing or invalid")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func isSafe(method string) bool {
	return method == http.MethodGet || method == http.MethodHead || method == http.MethodOptions
}
