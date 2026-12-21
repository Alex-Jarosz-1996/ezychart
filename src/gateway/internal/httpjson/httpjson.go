// Package httpjson writes the gateway's JSON responses.
package httpjson

import (
	"encoding/json"
	"net/http"
)

// Write sends v as a JSON response with the given status code.
func Write(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	// The status line is already sent, so a failed write has no one to tell.
	_ = json.NewEncoder(w).Encode(v)
}

// Error sends the gateway's standard {"error": message} body.
func Error(w http.ResponseWriter, status int, message string) {
	Write(w, status, map[string]string{"error": message})
}
