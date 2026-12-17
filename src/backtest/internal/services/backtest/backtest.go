// Package backtest runs trading strategies over a price history and reports
// the trades each would have made.
package backtest

import (
	"errors"
	"fmt"

	"backtest/internal/models"
	"backtest/internal/services/strategy"
)

// Request limits. The route caps the body size to fit MaxPricePoints bars.
const (
	MaxPricePoints = 2000
	maxStrategies  = 4
)

// combinedKey names the result when several strategies run together.
const combinedKey = "combined"

// Run backtests req. It does no I/O, so every error it returns describes an
// invalid request and its message is safe to show the caller.
func Run(req models.BacktestRequest) (models.BacktestResponse, error) {
	if err := checkSizes(req); err != nil {
		return models.BacktestResponse{}, err
	}
	resolved, err := resolveStrategies(req.Strategies, req.Params)
	if err != nil {
		return models.BacktestResponse{}, err
	}

	closes := make([]float64, len(req.Prices))
	volumes := make([]float64, len(req.Prices))
	dates := make([]string, len(req.Prices))
	for i, p := range req.Prices {
		closes[i] = p.Close
		volumes[i] = p.Volume
		dates[i] = p.Date
	}

	allTrades := make([][]strategy.Trade, len(resolved))
	for i, s := range resolved {
		allTrades[i] = s.run(closes, volumes)
	}

	resp := models.BacktestResponse{
		Results:       make(map[string]models.StrategyResult),
		BuyAndHoldPct: buyAndHoldPct(closes),
	}
	if len(resolved) == 1 {
		resp.Results[req.Strategies[0]] = buildResult(allTrades[0], closes, dates)
	} else {
		// Several strategies: only trade when ALL are simultaneously in a position.
		resp.Results[combinedKey] = buildResult(intersectPositions(allTrades, len(closes)), closes, dates)
	}
	return resp, nil
}

func checkSizes(req models.BacktestRequest) error {
	switch {
	case len(req.Prices) == 0:
		return errors.New("prices must not be empty")
	case len(req.Prices) > MaxPricePoints:
		return fmt.Errorf("too many price points (max %d)", MaxPricePoints)
	case len(req.Strategies) == 0:
		return errors.New("at least one strategy is required")
	case len(req.Strategies) > maxStrategies:
		return fmt.Errorf("too many strategies (max %d)", maxStrategies)
	}
	return nil
}

func buyAndHoldPct(closes []float64) float64 {
	if len(closes) < 2 || closes[0] == 0 {
		return 0
	}
	return (closes[len(closes)-1]/closes[0] - 1) * 100
}

// intersectPositions builds a combined trade list where a position is held only
// when ALL individual strategies are simultaneously in a position (AND logic).
func intersectPositions(allTrades [][]strategy.Trade, n int) []strategy.Trade {
	if len(allTrades) == 0 {
		return nil
	}

	masks := make([][]bool, len(allTrades))
	for i, trades := range allTrades {
		mask := make([]bool, n)
		for _, t := range trades {
			for j := t.BuyIdx; j <= t.SellIdx; j++ {
				mask[j] = true
			}
		}
		masks[i] = mask
	}

	var result []strategy.Trade
	inPosition := false
	buyIdx := 0

	for i := range n {
		allIn := true
		for _, mask := range masks {
			if !mask[i] {
				allIn = false
				break
			}
		}
		if allIn && !inPosition {
			buyIdx = i
			inPosition = true
		} else if !allIn && inPosition {
			result = append(result, strategy.Trade{BuyIdx: buyIdx, SellIdx: i - 1})
			inPosition = false
		}
	}
	if inPosition {
		result = append(result, strategy.Trade{BuyIdx: buyIdx, SellIdx: n - 1})
	}

	return result
}

func buildResult(rawTrades []strategy.Trade, closes []float64, dates []string) models.StrategyResult {
	trades := make([]models.Trade, 0, len(rawTrades))
	signals := make([]models.Signal, 0, len(rawTrades)*2)
	compoundMultiplier := 1.0

	for _, t := range rawTrades {
		profitPct := (closes[t.SellIdx] - closes[t.BuyIdx]) / closes[t.BuyIdx] * 100
		trades = append(trades, models.Trade{
			BuyDate:   dates[t.BuyIdx],
			BuyPrice:  closes[t.BuyIdx],
			SellDate:  dates[t.SellIdx],
			SellPrice: closes[t.SellIdx],
			ProfitPct: profitPct,
		})
		signals = append(signals,
			models.Signal{Date: dates[t.BuyIdx], Type: models.BuySignal, Price: closes[t.BuyIdx]},
			models.Signal{Date: dates[t.SellIdx], Type: models.SellSignal, Price: closes[t.SellIdx]},
		)
		compoundMultiplier *= 1 + profitPct/100
	}

	return models.StrategyResult{
		Trades:         trades,
		TotalProfitPct: (compoundMultiplier - 1) * 100,
		Signals:        signals,
	}
}
