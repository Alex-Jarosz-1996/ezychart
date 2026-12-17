package middleware

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// A writer that cannot change deadlines (here, a recorder) must not stop the
// request: the route still runs, and the failure is logged.
func TestExtendWriteDeadline_UnsupportedWriterStillServes(t *testing.T) {
	var buf bytes.Buffer
	served := false
	inner := http.HandlerFunc(func(http.ResponseWriter, *http.Request) { served = true })

	ExtendWriteDeadline(slog.New(slog.NewTextHandler(&buf, nil)), time.Minute, inner).
		ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/chat", nil))

	if !served {
		t.Error("the wrapped handler did not run")
	}
	if !strings.Contains(buf.String(), "could not extend write deadline") {
		t.Errorf("log = %q, want a warning", buf.String())
	}
}
