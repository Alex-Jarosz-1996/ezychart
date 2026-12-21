package main

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/redis/go-redis/v9"

	"gateway/internal/cache"
	"gateway/internal/middleware"
	"gateway/internal/proxy"
	"gateway/internal/quota"
	"gateway/internal/routes"
)

// --- Server timeouts ---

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

	// With the timeout in place the server closes (or 408s) promptly. Without
	// it this read blocks until the deadline below.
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

// --- Streaming against WriteTimeout ---

const (
	streamEvents   = 5
	streamInterval = 100 * time.Millisecond
	// Shorter than the whole stream (5 x 100ms), so it fires mid-answer.
	shortWriteTimeout = 200 * time.Millisecond
)

var testSecret = []byte("test-secret-that-is-at-least-32-bytes")

// startGateway runs the real handler stack (access log, routes, proxies) on a
// real server with the given WriteTimeout, in front of an upstream that
// streams SSE events slowly on every path.
func startGateway(t *testing.T, writeTimeout time.Duration) string {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		for i := range streamEvents {
			fmt.Fprintf(w, "data: %d\n\n", i)
			w.(http.Flusher).Flush()
			time.Sleep(streamInterval)
		}
	}))
	t.Cleanup(upstream.Close)
	target, err := url.Parse(upstream.URL)
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}

	rdb := redis.NewClient(&redis.Options{Addr: miniredis.RunT(t).Addr()})
	t.Cleanup(func() { _ = rdb.Close() })
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	responses, quotas := cache.New(rdb), quota.NewTracker(rdb)
	gw := routes.NewGateway(responses, quotas,
		proxy.NewAPI(target, responses, quotas, logger), proxy.NewBacktest(target, logger), logger)

	ln, err := (&net.ListenConfig{}).Listen(context.Background(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	srv := newServer(ln.Addr().String(), middleware.AccessLog(logger, routes.NewMux(gw, testSecret, logger)))
	srv.WriteTimeout = writeTimeout
	go func() { _ = srv.Serve(ln) }() // returns ErrServerClosed on Close
	t.Cleanup(func() { _ = srv.Close() })
	return "http://" + ln.Addr().String()
}

// readEvents posts to path and counts the SSE events received before the
// stream ended, cleanly or not.
func readEvents(t *testing.T, baseURL, path string) (int, error) {
	t.Helper()
	const csrf = "csrf-token-for-tests"
	now := time.Now()
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"iss":  "ezychart-backend",
		"aud":  "ezychart",
		"iat":  now.Unix(),
		"exp":  now.Add(time.Hour).Unix(),
		"csrf": csrf,
	}).SignedString(testSecret)
	if err != nil {
		t.Fatalf("sign token: %v", err)
	}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPost, baseURL+path, strings.NewReader(`{}`))
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.AddCookie(&http.Cookie{Name: middleware.SessionCookie, Value: token})
	req.Header.Set(middleware.CSRFHeader, csrf)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()

	events := 0
	scanner := bufio.NewScanner(resp.Body)
	for scanner.Scan() {
		if strings.HasPrefix(scanner.Text(), "data: ") {
			events++
		}
	}
	return events, scanner.Err()
}

// The chat answer streams for longer than the server's WriteTimeout and must
// still arrive whole: /api/chat extends its own write deadline.
func TestChatStreamOutlastsWriteTimeout(t *testing.T) {
	baseURL := startGateway(t, shortWriteTimeout)

	events, err := readEvents(t, baseURL, "/api/chat")
	if err != nil || events != streamEvents {
		t.Fatalf("got %d events (err %v), want all %d — the stream was cut by WriteTimeout", events, err, streamEvents)
	}
}

// Every other route stays bounded by WriteTimeout. Without this, the chat test
// would pass just as well with no timeout at all.
func TestOtherRoutesAreCutAtWriteTimeout(t *testing.T) {
	baseURL := startGateway(t, shortWriteTimeout)

	events, err := readEvents(t, baseURL, "/api/unlisted/stream")
	if err == nil && events == streamEvents {
		t.Fatalf("got all %d events — WriteTimeout did not bound the response", events)
	}
}
