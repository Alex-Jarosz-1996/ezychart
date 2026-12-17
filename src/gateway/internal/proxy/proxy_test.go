package proxy

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"

	"gateway/internal/cache"
	"gateway/internal/quota"
)

// http.DefaultTransport leaves ResponseHeaderTimeout at zero. Both proxies must
// override it, or an upstream that accepts a connection and then goes quiet
// pins the request open for as long as the client will wait.
func TestProxyTransportsBoundResponseHeaders(t *testing.T) {
	target, err := url.Parse("http://127.0.0.1:1")
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	rdb := redis.NewClient(&redis.Options{Addr: miniredis.RunT(t).Addr()})
	t.Cleanup(func() { _ = rdb.Close() })
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	for name, proxy := range map[string]*httputil.ReverseProxy{
		"api":      NewAPI(target, cache.New(rdb), quota.NewTracker(rdb), logger),
		"backtest": NewBacktest(target, logger),
	} {
		transport, ok := proxy.Transport.(*http.Transport)
		if !ok {
			t.Errorf("%s proxy: Transport is %T, want *http.Transport", name, proxy.Transport)
			continue
		}
		if transport.ResponseHeaderTimeout == 0 {
			t.Errorf("%s proxy: ResponseHeaderTimeout is unset — a hung upstream would never time out", name)
		}
		// Cloned from DefaultTransport, so the dial and TLS bounds must survive.
		if transport.TLSHandshakeTimeout == 0 {
			t.Errorf("%s proxy: TLSHandshakeTimeout lost when cloning DefaultTransport", name)
		}
	}
}
