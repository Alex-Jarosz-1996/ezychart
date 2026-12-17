package routes

import (
	"bytes"
	"flag"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"testing"
)

var updateGolden = flag.Bool("update", false, "rewrite testdata/golden from the current handler")

// goldenPrices is a deterministic series with trend and two cycles, so every
// strategy opens and closes several positions.
func goldenPrices() []map[string]any {
	prices := make([]map[string]any, 300)
	for i := range prices {
		x := float64(i)
		prices[i] = map[string]any{
			"date":   fmt.Sprintf("2024-%03d", i+1),
			"close":  100 + 10*math.Sin(x/7) + 5*math.Sin(x/3) + 0.05*x,
			"volume": 1_000_000 + 200_000*math.Sin(x/5),
		}
	}
	return prices
}

var goldenCases = map[string]map[string]any{
	"sma_default":   {"strategies": []string{"sma"}},
	"sma_custom":    {"strategies": []string{"sma"}, "params": map[string]any{"sma": map[string]any{"short_period": 5, "long_period": 15}}},
	"rsi_default":   {"strategies": []string{"rsi"}},
	"rsi_custom":    {"strategies": []string{"rsi"}, "params": map[string]any{"rsi": map[string]any{"period": 7, "overbought": 65, "oversold": 35}}},
	"macd_default":  {"strategies": []string{"macd"}},
	"vmacd_default": {"strategies": []string{"vmacd"}},
	"combined_two":  {"strategies": []string{"sma", "macd"}, "params": map[string]any{"sma": map[string]any{"short_period": 5, "long_period": 15}}},
	"combined_all":  {"strategies": []string{"sma", "rsi", "macd", "vmacd"}},
	"err_unknown":   {"strategies": []string{"nope"}},
	"err_sma_order": {"strategies": []string{"sma"}, "params": map[string]any{"sma": map[string]any{"short_period": 30, "long_period": 10}}},
	"err_no_prices": {"strategies": []string{"sma"}, "prices": []any{}},
}

// TestGoldenResponses pins the exact bytes the run endpoint returns, so a
// restructuring of the service can be checked against what it did before.
func TestGoldenResponses(t *testing.T) {
	for name, body := range goldenCases {
		t.Run(name, func(t *testing.T) {
			if _, ok := body["prices"]; !ok {
				body["prices"] = goldenPrices()
			}
			w := postRun(t, body, makeToken(t))
			got := fmt.Sprintf("%d\n%s", w.Code, w.Body.Bytes())

			path := filepath.Join("testdata", "golden", name+".txt")
			if *updateGolden {
				if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(path, []byte(got), 0o600); err != nil {
					t.Fatal(err)
				}
				return
			}
			want, err := os.ReadFile(path)
			if err != nil {
				t.Fatalf("read golden: %v", err)
			}
			if !bytes.Equal([]byte(got), want) {
				t.Errorf("response differs from %s\n got: %.300s\nwant: %.300s", path, got, want)
			}
		})
	}
}
