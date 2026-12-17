package middleware

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// logLines decodes each JSON log line written to buf.
func logLines(t *testing.T, buf *bytes.Buffer) []map[string]any {
	t.Helper()
	var lines []map[string]any
	for _, raw := range strings.Split(strings.TrimSpace(buf.String()), "\n") {
		var line map[string]any
		if err := json.Unmarshal([]byte(raw), &line); err != nil {
			t.Fatalf("log line is not JSON: %v (%q)", err, raw)
		}
		lines = append(lines, line)
	}
	return lines
}

func TestAccessLog(t *testing.T) {
	t.Run("forwards the caller's request id and tags every log line with it", func(t *testing.T) {
		var buf bytes.Buffer
		logger := slog.New(WithRequestID(slog.NewJSONHandler(&buf, nil)))
		var forwarded string
		inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			forwarded = r.Header.Get("X-Request-ID")
			logger.WarnContext(r.Context(), "inside the handler")
			w.WriteHeader(http.StatusTeapot)
		})
		req := httptest.NewRequest(http.MethodGet, "/api/quote/AAPL", nil)
		req.Header.Set("X-Request-ID", "req-123")

		AccessLog(logger, inner).ServeHTTP(httptest.NewRecorder(), req)

		if forwarded != "req-123" {
			t.Errorf("upstream saw X-Request-ID %q, want req-123", forwarded)
		}
		lines := logLines(t, &buf)
		if len(lines) != 2 {
			t.Fatalf("got %d log lines, want 2", len(lines))
		}
		for _, line := range lines {
			if line["request_id"] != "req-123" {
				t.Errorf("line %v has request_id %v, want req-123", line["msg"], line["request_id"])
			}
		}
		if lines[1]["status"] != float64(http.StatusTeapot) {
			t.Errorf("access log status = %v, want 418", lines[1]["status"])
		}
	})

	t.Run("generates a request id when absent and forwards it", func(t *testing.T) {
		var forwarded string
		inner := http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			forwarded = r.Header.Get("X-Request-ID")
		})
		discard := slog.New(slog.DiscardHandler)
		AccessLog(discard, inner).ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil))

		if len(forwarded) != 2*requestIDBytes {
			t.Errorf("forwarded X-Request-ID %q, want %d hex characters", forwarded, 2*requestIDBytes)
		}
	})
}

func TestWithRequestID_LeavesLinesOutsideARequestAlone(t *testing.T) {
	var buf bytes.Buffer
	slog.New(WithRequestID(slog.NewJSONHandler(&buf, nil))).With("component", "startup").Info("connected")

	line := logLines(t, &buf)[0]
	if _, ok := line["request_id"]; ok {
		t.Errorf("line %v has a request_id outside any request", line)
	}
	if line["component"] != "startup" {
		t.Errorf("attributes added with With were lost: %v", line)
	}
}
