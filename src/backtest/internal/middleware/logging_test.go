package middleware

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestAccessLog(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusTeapot) })

	t.Run("keeps the gateway's request id and logs it", func(t *testing.T) {
		var buf bytes.Buffer
		req := httptest.NewRequest(http.MethodPost, "/api/backtest/run", nil)
		req.Header.Set("X-Request-ID", "req-123")
		w := httptest.NewRecorder()

		AccessLog(slog.New(slog.NewJSONHandler(&buf, nil)), ok).ServeHTTP(w, req)

		if got := w.Header().Get("X-Request-ID"); got != "req-123" {
			t.Errorf("X-Request-ID = %q, want req-123", got)
		}
		var entry map[string]any
		if err := json.Unmarshal(buf.Bytes(), &entry); err != nil {
			t.Fatalf("log line is not JSON: %v (%q)", err, buf.String())
		}
		if entry["request_id"] != "req-123" || entry["status"] != float64(http.StatusTeapot) {
			t.Errorf("log entry = %v, want request_id req-123 and status 418", entry)
		}
	})

	t.Run("generates a request id when absent", func(t *testing.T) {
		w := httptest.NewRecorder()
		AccessLog(discardLogger, ok).ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/", nil))
		if got := w.Header().Get("X-Request-ID"); len(got) != 2*requestIDBytes {
			t.Errorf("X-Request-ID = %q, want %d hex characters", got, 2*requestIDBytes)
		}
	})

	t.Run("does not log health checks", func(t *testing.T) {
		var buf bytes.Buffer
		w := httptest.NewRecorder()
		AccessLog(slog.New(slog.NewJSONHandler(&buf, nil)), ok).ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/health", nil))
		if buf.Len() != 0 {
			t.Errorf("logged %q, want nothing", buf.String())
		}
	})
}
