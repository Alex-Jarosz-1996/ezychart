// Package middleware holds the handlers that run before a route: access
// logging, rate limiting and authentication.
package middleware

import (
	"encoding/json"
	"net/http"
)

// WriteJSONError sends the service's standard {"error": message} body.
func WriteJSONError(w http.ResponseWriter, message string, status int) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	// The status line is already sent, so a failed write has no one to tell.
	_ = json.NewEncoder(w).Encode(map[string]string{"error": message})
}
