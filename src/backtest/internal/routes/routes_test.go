package routes

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"backtest/internal/middleware"
	"backtest/internal/models"

	"github.com/golang-jwt/jwt/v5"
)

// --- helpers ---

var testSecret = []byte("test-secret-that-is-at-least-32-bytes")

const testCSRF = "csrf-token-for-tests"

// makeToken signs a valid session token whose CSRF claim is testCSRF.
func makeToken(t *testing.T) string {
	t.Helper()
	now := time.Now()
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"iss":  "ezychart-backend",
		"aud":  "ezychart",
		"iat":  now.Unix(),
		"exp":  now.Add(time.Hour).Unix(),
		"csrf": testCSRF,
	})
	s, err := tok.SignedString(testSecret)
	if err != nil {
		t.Fatalf("sign token: %v", err)
	}
	return s
}

// withSession sends token as the session cookie, with its CSRF header, as the
// browser does after logging in.
func withSession(req *http.Request, token string) {
	req.AddCookie(&http.Cookie{Name: middleware.SessionCookie, Value: token})
	req.Header.Set(middleware.CSRFHeader, testCSRF)
}

func postRun(t *testing.T, body any, token string) *httptest.ResponseRecorder {
	t.Helper()
	b, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPost, "/api/backtest/run", bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		withSession(req, token)
	}
	w := httptest.NewRecorder()
	authedRun().ServeHTTP(w, req)
	return w
}

// authedRun is the run handler behind authentication, as in NewMux but
// without the rate limiter, which has tests of its own.
func authedRun() http.Handler {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	return middleware.RequireSession(testSecret, logger, &runHandler{logger: logger})
}

func linearPrices(n int) []models.PricePoint {
	pp := make([]models.PricePoint, n)
	for i := range pp {
		pp[i] = models.PricePoint{
			Date:   fmt.Sprintf("2024-01-%03d", i+1),
			Close:  100.0 + float64(i),
			Volume: 1_000_000,
		}
	}
	return pp
}

// --- handleRun HTTP ---

func TestHandleRun_NoToken(t *testing.T) {
	w := postRun(t, map[string]any{}, "")
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", w.Code)
	}
}

func TestHandleRun_InvalidToken(t *testing.T) {
	w := postRun(t, map[string]any{}, "not-a-jwt")
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", w.Code)
	}
}

func TestHandleRun_MethodNotAllowed(t *testing.T) {
	tok := makeToken(t)
	req := httptest.NewRequest(http.MethodGet, "/api/backtest/run", nil)
	withSession(req, tok)
	w := httptest.NewRecorder()
	authedRun().ServeHTTP(w, req)
	if w.Code != http.StatusMethodNotAllowed {
		t.Fatalf("expected 405, got %d", w.Code)
	}
}

func TestHandleRun_EmptyPrices(t *testing.T) {
	tok := makeToken(t)
	body := map[string]any{"prices": []models.PricePoint{}, "strategies": []string{"sma"}}
	w := postRun(t, body, tok)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", w.Code)
	}
}

func TestHandleRun_TooManyPrices(t *testing.T) {
	tok := makeToken(t)
	body := map[string]any{"prices": linearPrices(2001), "strategies": []string{"sma"}}
	w := postRun(t, body, tok)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", w.Code)
	}
}

func TestHandleRun_NoStrategies(t *testing.T) {
	tok := makeToken(t)
	body := map[string]any{"prices": linearPrices(60), "strategies": []string{}}
	w := postRun(t, body, tok)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", w.Code)
	}
}

func TestHandleRun_TooManyStrategies(t *testing.T) {
	tok := makeToken(t)
	body := map[string]any{
		"prices":     linearPrices(100),
		"strategies": []string{"sma", "rsi", "macd", "vmacd", "sma"},
	}
	w := postRun(t, body, tok)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", w.Code)
	}
}

func TestHandleRun_InvalidSMAParams(t *testing.T) {
	tok := makeToken(t)
	body := models.BacktestRequest{
		Prices:     linearPrices(100),
		Strategies: []string{"sma"},
		Params:     models.StrategyParams{SMA: &models.SMAParams{ShortPeriod: 50, LongPeriod: 20}},
	}
	w := postRun(t, body, tok)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d: %s", w.Code, w.Body.String())
	}
}

func TestHandleRun_UnknownStrategy(t *testing.T) {
	tok := makeToken(t)
	body := map[string]any{"prices": linearPrices(100), "strategies": []string{"bollinger"}}
	w := postRun(t, body, tok)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", w.Code)
	}
}

func TestHandleRun_ValidSMASingleStrategy(t *testing.T) {
	tok := makeToken(t)
	body := models.BacktestRequest{
		Prices:     linearPrices(100),
		Strategies: []string{"sma"},
	}
	w := postRun(t, body, tok)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
	}

	var resp models.BacktestResponse
	if err := json.NewDecoder(w.Body).Decode(&resp); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if _, ok := resp.Results["sma"]; !ok {
		t.Fatal("expected 'sma' key in results")
	}
}

func TestHandleRun_MultipleStrategiesReturnsCombined(t *testing.T) {
	tok := makeToken(t)
	body := models.BacktestRequest{
		Prices:     linearPrices(100),
		Strategies: []string{"sma", "rsi"},
	}
	w := postRun(t, body, tok)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
	}

	var resp models.BacktestResponse
	if err := json.NewDecoder(w.Body).Decode(&resp); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if _, ok := resp.Results["combined"]; !ok {
		t.Fatal("expected 'combined' key in results for multi-strategy run")
	}
}

func TestHandleRun_BuyAndHoldCalculation(t *testing.T) {
	tok := makeToken(t)
	// close[0]=100, close[59]=159 → buy-and-hold = 59%
	body := models.BacktestRequest{
		Prices:     linearPrices(60),
		Strategies: []string{"sma"},
	}
	w := postRun(t, body, tok)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	var resp models.BacktestResponse
	if err := json.NewDecoder(w.Body).Decode(&resp); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if resp.BuyAndHoldPct < 58.9 || resp.BuyAndHoldPct > 59.1 {
		t.Fatalf("expected ~59%% buy-and-hold, got %.4f", resp.BuyAndHoldPct)
	}
}

func TestHandleRun_ValidRSI(t *testing.T) {
	tok := makeToken(t)
	body := models.BacktestRequest{
		Prices:     linearPrices(60),
		Strategies: []string{"rsi"},
	}
	w := postRun(t, body, tok)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
	}
}

func TestHandleRun_ValidMACD(t *testing.T) {
	tok := makeToken(t)
	body := models.BacktestRequest{
		Prices:     linearPrices(100),
		Strategies: []string{"macd"},
	}
	w := postRun(t, body, tok)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
	}
}

func TestHandleRun_ValidVMACD(t *testing.T) {
	tok := makeToken(t)
	body := models.BacktestRequest{
		Prices:     linearPrices(100),
		Strategies: []string{"vmacd"},
	}
	w := postRun(t, body, tok)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
	}
}

func TestHandleRun_WithoutCSRFHeaderIsForbidden(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "/api/backtest/run", bytes.NewReader([]byte(`{}`)))
	req.AddCookie(&http.Cookie{Name: middleware.SessionCookie, Value: makeToken(t)})
	w := httptest.NewRecorder()
	authedRun().ServeHTTP(w, req)
	if w.Code != http.StatusForbidden {
		t.Fatalf("expected 403, got %d", w.Code)
	}
}
