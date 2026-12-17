package main

import (
	"net"
	"net/http"
	"testing"
	"time"
)

// --- Server timeouts ---

// This service does not stream, so every phase of a request is bounded —
// including WriteTimeout, which the gateway must leave unset for SSE.
func TestServerTimeoutsAreConfigured(t *testing.T) {
	srv := newServer(":0", http.NewServeMux())

	if srv.ReadHeaderTimeout != readHeaderTimeout {
		t.Errorf("ReadHeaderTimeout=%v, want %v", srv.ReadHeaderTimeout, readHeaderTimeout)
	}
	if srv.ReadTimeout != readTimeout {
		t.Errorf("ReadTimeout=%v, want %v", srv.ReadTimeout, readTimeout)
	}
	if srv.WriteTimeout != writeTimeout {
		t.Errorf("WriteTimeout=%v, want %v", srv.WriteTimeout, writeTimeout)
	}
	if srv.IdleTimeout != idleTimeout {
		t.Errorf("IdleTimeout=%v, want %v", srv.IdleTimeout, idleTimeout)
	}
}

// WriteTimeout must stay above nginx's 30s proxy_read_timeout so that a slow
// backtest surfaces as an nginx gateway timeout rather than a truncated
// response from this service.
func TestWriteTimeoutExceedsNginxProxyReadTimeout(t *testing.T) {
	const nginxProxyReadTimeout = 30 * time.Second

	if writeTimeout <= nginxProxyReadTimeout {
		t.Errorf("writeTimeout=%v, want > %v (nginx proxy_read_timeout for /api/backtest/)",
			writeTimeout, nginxProxyReadTimeout)
	}
}

// A connection that opens and then dribbles headers must be dropped rather than
// held open indefinitely. ReadHeaderTimeout is shortened here to keep the test
// fast; the production value is asserted separately above.
func TestSlowHeaderConnectionIsDropped(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}

	srv := newServer(ln.Addr().String(), http.NewServeMux())
	srv.ReadHeaderTimeout = 200 * time.Millisecond
	go func() { _ = srv.Serve(ln) }() // returns ErrServerClosed on Close
	t.Cleanup(func() { _ = srv.Close() })

	conn, err := net.Dial("tcp", ln.Addr().String())
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.Close()

	// Request headers are never terminated, so the server is left waiting.
	if _, err := conn.Write([]byte("GET /health HTTP/1.1\r\nHost: localhost\r\n")); err != nil {
		t.Fatalf("write: %v", err)
	}

	if err := conn.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatalf("set deadline: %v", err)
	}
	start := time.Now()
	_, _ = conn.Read(make([]byte, 1))
	elapsed := time.Since(start)

	if elapsed > 3*time.Second {
		t.Errorf("connection held open for %v — ReadHeaderTimeout did not fire", elapsed)
	}
}
