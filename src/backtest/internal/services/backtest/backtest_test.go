package backtest

import (
	"testing"

	"backtest/internal/models"
	"backtest/internal/services/strategy"
)

// --- resolveStrategies ---

func TestValidateParams_SMADefaults(t *testing.T) {
	if _, err := resolveStrategies([]string{"sma"}, models.StrategyParams{}); err != nil {
		t.Fatalf("unexpected error with SMA defaults: %v", err)
	}
}

func TestValidateParams_SMAValid(t *testing.T) {
	p := models.StrategyParams{SMA: &models.SMAParams{ShortPeriod: 10, LongPeriod: 30}}
	if _, err := resolveStrategies([]string{"sma"}, p); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestValidateParams_SMAShortGELong(t *testing.T) {
	p := models.StrategyParams{SMA: &models.SMAParams{ShortPeriod: 50, LongPeriod: 20}}
	if _, err := resolveStrategies([]string{"sma"}, p); err == nil {
		t.Fatal("expected error: short >= long")
	}
}

func TestValidateParams_SMAEqualPeriods(t *testing.T) {
	p := models.StrategyParams{SMA: &models.SMAParams{ShortPeriod: 20, LongPeriod: 20}}
	if _, err := resolveStrategies([]string{"sma"}, p); err == nil {
		t.Fatal("expected error: short == long")
	}
}

func TestValidateParams_SMAShortOutOfRange(t *testing.T) {
	p := models.StrategyParams{SMA: &models.SMAParams{ShortPeriod: 0, LongPeriod: 50}}
	if _, err := resolveStrategies([]string{"sma"}, p); err == nil {
		t.Fatal("expected error: short_period < 1")
	}
}

func TestValidateParams_RSIDefaults(t *testing.T) {
	if _, err := resolveStrategies([]string{"rsi"}, models.StrategyParams{}); err != nil {
		t.Fatalf("unexpected error with RSI defaults: %v", err)
	}
}

func TestValidateParams_RSIOversoldGEOverbought(t *testing.T) {
	p := models.StrategyParams{RSI: &models.RSIParams{Period: 14, Overbought: 30, Oversold: 70}}
	if _, err := resolveStrategies([]string{"rsi"}, p); err == nil {
		t.Fatal("expected error: oversold >= overbought")
	}
}

func TestValidateParams_RSIPeriodTooLow(t *testing.T) {
	p := models.StrategyParams{RSI: &models.RSIParams{Period: 1, Overbought: 70, Oversold: 30}}
	if _, err := resolveStrategies([]string{"rsi"}, p); err == nil {
		t.Fatal("expected error: period < 2")
	}
}

func TestValidateParams_MACDDefaults(t *testing.T) {
	if _, err := resolveStrategies([]string{"macd"}, models.StrategyParams{}); err != nil {
		t.Fatalf("unexpected error with MACD defaults: %v", err)
	}
}

func TestValidateParams_MACDFastGESlow(t *testing.T) {
	p := models.StrategyParams{MACD: &models.MACDParams{FastPeriod: 26, SlowPeriod: 12, SignalPeriod: 9}}
	if _, err := resolveStrategies([]string{"macd"}, p); err == nil {
		t.Fatal("expected error: fast >= slow")
	}
}

func TestValidateParams_VMACDDefaults(t *testing.T) {
	if _, err := resolveStrategies([]string{"vmacd"}, models.StrategyParams{}); err != nil {
		t.Fatalf("unexpected error with VMACD defaults: %v", err)
	}
}

// --- intersectPositions ---

func TestIntersectPositions_NoOverlap(t *testing.T) {
	allTrades := [][]strategy.Trade{
		{{BuyIdx: 0, SellIdx: 4}},
		{{BuyIdx: 6, SellIdx: 9}},
	}
	result := intersectPositions(allTrades, 10)
	if len(result) != 0 {
		t.Fatalf("expected no trades, got %d", len(result))
	}
}

func TestIntersectPositions_FullOverlap(t *testing.T) {
	allTrades := [][]strategy.Trade{
		{{BuyIdx: 2, SellIdx: 7}},
		{{BuyIdx: 1, SellIdx: 8}},
	}
	result := intersectPositions(allTrades, 10)
	if len(result) != 1 {
		t.Fatalf("expected 1 trade, got %d", len(result))
	}
	if result[0].BuyIdx != 2 || result[0].SellIdx != 7 {
		t.Fatalf("expected [2,7], got [%d,%d]", result[0].BuyIdx, result[0].SellIdx)
	}
}

func TestIntersectPositions_PartialOverlap(t *testing.T) {
	allTrades := [][]strategy.Trade{
		{{BuyIdx: 0, SellIdx: 5}},
		{{BuyIdx: 3, SellIdx: 9}},
	}
	result := intersectPositions(allTrades, 10)
	if len(result) != 1 {
		t.Fatalf("expected 1 trade, got %d", len(result))
	}
	if result[0].BuyIdx != 3 || result[0].SellIdx != 5 {
		t.Fatalf("expected [3,5], got [%d,%d]", result[0].BuyIdx, result[0].SellIdx)
	}
}

func TestIntersectPositions_NilInput(t *testing.T) {
	result := intersectPositions(nil, 10)
	if result != nil {
		t.Fatalf("expected nil, got %v", result)
	}
}

// --- buildResult ---

func TestBuildResult_SingleTradeProfit(t *testing.T) {
	closes := []float64{100.0, 110.0, 105.0}
	dates := []string{"2024-01-01", "2024-01-02", "2024-01-03"}
	trades := []strategy.Trade{{BuyIdx: 0, SellIdx: 1}}

	result := buildResult(trades, closes, dates)

	if len(result.Trades) != 1 {
		t.Fatalf("expected 1 trade, got %d", len(result.Trades))
	}
	if got := result.Trades[0].ProfitPct; got < 9.9 || got > 10.1 {
		t.Fatalf("expected ~10%% profit, got %.4f", got)
	}
	if result.TotalProfitPct < 9.9 || result.TotalProfitPct > 10.1 {
		t.Fatalf("expected ~10%% total profit, got %.4f", result.TotalProfitPct)
	}
}

func TestBuildResult_BuySellSignals(t *testing.T) {
	closes := []float64{100.0, 110.0}
	dates := []string{"2024-01-01", "2024-01-02"}
	trades := []strategy.Trade{{BuyIdx: 0, SellIdx: 1}}

	result := buildResult(trades, closes, dates)

	if len(result.Signals) != 2 {
		t.Fatalf("expected 2 signals, got %d", len(result.Signals))
	}
	if result.Signals[0].Type != "buy" {
		t.Fatalf("expected first signal type 'buy', got %q", result.Signals[0].Type)
	}
	if result.Signals[1].Type != "sell" {
		t.Fatalf("expected second signal type 'sell', got %q", result.Signals[1].Type)
	}
	if result.Signals[0].Price != 100.0 {
		t.Fatalf("expected buy signal price 100, got %.2f", result.Signals[0].Price)
	}
}

func TestBuildResult_CompoundProfit(t *testing.T) {
	// Two consecutive +10% trades → 1.1 × 1.1 = 1.21 → 21% compound
	closes := []float64{100.0, 110.0, 121.0}
	dates := []string{"d1", "d2", "d3"}
	trades := []strategy.Trade{
		{BuyIdx: 0, SellIdx: 1},
		{BuyIdx: 1, SellIdx: 2},
	}

	result := buildResult(trades, closes, dates)

	if result.TotalProfitPct < 20.9 || result.TotalProfitPct > 21.1 {
		t.Fatalf("expected ~21%% compound profit, got %.4f", result.TotalProfitPct)
	}
}

func TestBuildResult_NoTrades(t *testing.T) {
	closes := []float64{100.0, 110.0}
	dates := []string{"d1", "d2"}

	result := buildResult(nil, closes, dates)

	if len(result.Trades) != 0 {
		t.Fatalf("expected 0 trades, got %d", len(result.Trades))
	}
	if result.TotalProfitPct != 0 {
		t.Fatalf("expected 0%% total profit with no trades, got %.4f", result.TotalProfitPct)
	}
}

// Each parameter accepts its documented bounds and rejects one step beyond.
func TestResolveStrategies_ParameterBounds(t *testing.T) {
	tests := []struct {
		name    string
		params  models.StrategyParams
		wantErr bool
	}{
		{"sma shortest", models.StrategyParams{SMA: &models.SMAParams{ShortPeriod: 1, LongPeriod: 2}}, false},
		{"sma short too low", models.StrategyParams{SMA: &models.SMAParams{ShortPeriod: 0, LongPeriod: 2}}, true},
		{"sma longest", models.StrategyParams{SMA: &models.SMAParams{ShortPeriod: 200, LongPeriod: 500}}, false},
		{"sma short too high", models.StrategyParams{SMA: &models.SMAParams{ShortPeriod: 201, LongPeriod: 500}}, true},
		{"sma long too high", models.StrategyParams{SMA: &models.SMAParams{ShortPeriod: 20, LongPeriod: 501}}, true},
		{"rsi bounds", models.StrategyParams{RSI: &models.RSIParams{Period: 2, Overbought: 100, Oversold: 0}}, false},
		{"rsi period too high", models.StrategyParams{RSI: &models.RSIParams{Period: 101, Overbought: 70, Oversold: 30}}, true},
		{"rsi overbought too low", models.StrategyParams{RSI: &models.RSIParams{Period: 14, Overbought: 49, Oversold: 30}}, true},
		{"rsi oversold too high", models.StrategyParams{RSI: &models.RSIParams{Period: 14, Overbought: 70, Oversold: 51}}, true},
		{"macd bounds", models.StrategyParams{MACD: &models.MACDParams{FastPeriod: 100, SlowPeriod: 200, SignalPeriod: 100}}, false},
		{"macd slow too high", models.StrategyParams{MACD: &models.MACDParams{FastPeriod: 12, SlowPeriod: 201, SignalPeriod: 9}}, true},
		{"macd signal too low", models.StrategyParams{MACD: &models.MACDParams{FastPeriod: 12, SlowPeriod: 26, SignalPeriod: 0}}, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			var names []string
			if tt.params.SMA != nil {
				names = append(names, "sma")
			}
			if tt.params.RSI != nil {
				names = append(names, "rsi")
			}
			if tt.params.MACD != nil {
				names = append(names, "macd")
			}
			_, err := resolveStrategies(names, tt.params)
			if (err != nil) != tt.wantErr {
				t.Errorf("err = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}
