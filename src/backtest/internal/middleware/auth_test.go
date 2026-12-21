package middleware

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

var testSecret = []byte("test-secret-that-is-at-least-32-bytes")

const testCSRF = "csrf-token-for-tests"

// claims are a valid session's; each case changes only what it tests.
func claims(change func(jwt.MapClaims)) jwt.MapClaims {
	now := time.Now()
	c := jwt.MapClaims{
		"iss":  "ezychart-backend",
		"aud":  "ezychart",
		"iat":  now.Unix(),
		"exp":  now.Add(time.Hour).Unix(),
		"csrf": testCSRF,
	}
	if change != nil {
		change(c)
	}
	return c
}

func sign(t *testing.T, method jwt.SigningMethod, key any, c jwt.MapClaims) string {
	t.Helper()
	token, err := jwt.NewWithClaims(method, c).SignedString(key)
	if err != nil {
		t.Fatalf("sign token: %v", err)
	}
	return token
}

func TestRequireSession(t *testing.T) {
	valid := sign(t, jwt.SigningMethodHS256, testSecret, claims(nil))
	tests := []struct {
		name   string
		method string
		cookie string
		bearer string
		csrf   string
		want   int
	}{
		{"valid session, read", http.MethodGet, valid, "", "", http.StatusOK},
		{"valid session, write with CSRF", http.MethodPost, valid, "", testCSRF, http.StatusOK},
		{"no cookie", http.MethodGet, "", "", "", http.StatusUnauthorized},
		{"bearer header is not a session", http.MethodGet, "", valid, "", http.StatusUnauthorized},
		{"garbage token", http.MethodGet, "not-a-jwt", "", "", http.StatusUnauthorized},
		{"expired", http.MethodGet, sign(t, jwt.SigningMethodHS256, testSecret, claims(func(c jwt.MapClaims) { c["exp"] = time.Now().Add(-time.Minute).Unix() })), "", "", http.StatusUnauthorized},
		{"no expiry", http.MethodGet, sign(t, jwt.SigningMethodHS256, testSecret, claims(func(c jwt.MapClaims) { delete(c, "exp") })), "", "", http.StatusUnauthorized},
		{"wrong audience", http.MethodGet, sign(t, jwt.SigningMethodHS256, testSecret, claims(func(c jwt.MapClaims) { c["aud"] = "someone-else" })), "", "", http.StatusUnauthorized},
		{"no audience", http.MethodGet, sign(t, jwt.SigningMethodHS256, testSecret, claims(func(c jwt.MapClaims) { delete(c, "aud") })), "", "", http.StatusUnauthorized},
		{"wrong issuer", http.MethodGet, sign(t, jwt.SigningMethodHS256, testSecret, claims(func(c jwt.MapClaims) { c["iss"] = "someone-else" })), "", "", http.StatusUnauthorized},
		{"no issuer", http.MethodGet, sign(t, jwt.SigningMethodHS256, testSecret, claims(func(c jwt.MapClaims) { delete(c, "iss") })), "", "", http.StatusUnauthorized},
		{"no CSRF claim", http.MethodGet, sign(t, jwt.SigningMethodHS256, testSecret, claims(func(c jwt.MapClaims) { delete(c, "csrf") })), "", "", http.StatusUnauthorized},
		{"other HMAC algorithm", http.MethodGet, sign(t, jwt.SigningMethodHS512, testSecret, claims(nil)), "", "", http.StatusUnauthorized},
		{"unsigned", http.MethodGet, sign(t, jwt.SigningMethodNone, jwt.UnsafeAllowNoneSignatureType, claims(nil)), "", "", http.StatusUnauthorized},
		{"signed with another secret", http.MethodGet, sign(t, jwt.SigningMethodHS256, []byte("another-secret-that-is-32-bytes-long"), claims(nil)), "", "", http.StatusUnauthorized},
		{"write without CSRF header", http.MethodPost, valid, "", "", http.StatusForbidden},
		{"write with wrong CSRF header", http.MethodPost, valid, "", "another-token", http.StatusForbidden},
		{"delete without CSRF header", http.MethodDelete, valid, "", "", http.StatusForbidden},
	}

	ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	handler := RequireSession(testSecret, slog.New(slog.DiscardHandler), ok)
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			req := httptest.NewRequest(tt.method, "/", nil)
			if tt.cookie != "" {
				req.AddCookie(&http.Cookie{Name: "__Host-ezychart_session", Value: tt.cookie})
			}
			if tt.bearer != "" {
				req.Header.Set("Authorization", "Bearer "+tt.bearer)
			}
			if tt.csrf != "" {
				req.Header.Set("X-CSRF-Token", tt.csrf)
			}
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, req)
			if w.Code != tt.want {
				t.Errorf("status = %d, want %d (body %s)", w.Code, tt.want, w.Body.String())
			}
		})
	}
}
