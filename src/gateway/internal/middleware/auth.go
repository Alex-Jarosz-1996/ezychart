// Package middleware holds the handlers that run before a route:
// authentication, access logging and per-route write deadlines.
package middleware

import (
	"net/http"
	"strings"

	"github.com/golang-jwt/jwt/v5"

	"gateway/internal/httpjson"
)

const bearerPrefix = "Bearer "

// RequireJWT rejects requests without a valid, unexpired HS256 bearer token
// signed with secret.
func RequireJWT(secret []byte, next http.Handler) http.Handler {
	parser := jwt.NewParser(
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithExpirationRequired(),
	)
	keyFunc := func(*jwt.Token) (any, error) { return secret, nil }

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tokenStr, found := strings.CutPrefix(r.Header.Get("Authorization"), bearerPrefix)
		if !found {
			httpjson.Error(w, http.StatusUnauthorized, "missing token")
			return
		}
		if _, err := parser.Parse(tokenStr, keyFunc); err != nil {
			httpjson.Error(w, http.StatusUnauthorized, "invalid token")
			return
		}
		next.ServeHTTP(w, r)
	})
}
