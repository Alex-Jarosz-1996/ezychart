package main

import (
	"errors"
	"fmt"

	"backtest/strategies"
)

// strategy is one trading strategy configured from a backtest request.
type strategy interface {
	validate() error
	run(closes, volumes []float64) []strategies.Trade
}

var defaultMACD = MACDParams{FastPeriod: 12, SlowPeriod: 26, SignalPeriod: 9}

// strategyBuilders configures each named strategy from the request, falling
// back to its defaults when the caller sent no params for it.
var strategyBuilders = map[string]func(StrategyParams) strategy{
	"sma": func(p StrategyParams) strategy { return orDefault(p.SMA, SMAParams{ShortPeriod: 20, LongPeriod: 50}) },
	"rsi": func(p StrategyParams) strategy {
		return orDefault(p.RSI, RSIParams{Period: 14, Overbought: 70, Oversold: 30})
	},
	"macd":  func(p StrategyParams) strategy { return orDefault(p.MACD, defaultMACD) },
	"vmacd": func(p StrategyParams) strategy { return orDefault(p.VMACD, VMACDParams(defaultMACD)) },
}

var errUnknownStrategy = errors.New("unknown strategy")

// resolveStrategies builds and validates every strategy named in the request.
func resolveStrategies(names []string, params StrategyParams) ([]strategy, error) {
	resolved := make([]strategy, 0, len(names))
	for _, name := range names {
		build, ok := strategyBuilders[name]
		if !ok {
			return nil, errUnknownStrategy
		}
		s := build(params)
		if err := s.validate(); err != nil {
			return nil, err
		}
		resolved = append(resolved, s)
	}
	return resolved, nil
}

func orDefault[T any](params *T, fallback T) T {
	if params == nil {
		return fallback
	}
	return *params
}

func (p SMAParams) validate() error {
	return firstError(
		checkRange("sma short_period", p.ShortPeriod, 1, 200),
		checkRange("sma long_period", p.LongPeriod, 1, 500),
		checkOrdered("sma short_period", "long_period", p.ShortPeriod, p.LongPeriod),
	)
}

func (p SMAParams) run(closes, _ []float64) []strategies.Trade {
	return strategies.SMA(closes, p.ShortPeriod, p.LongPeriod)
}

func (p RSIParams) validate() error {
	return firstError(
		checkRange("rsi period", p.Period, 2, 100),
		checkRange("rsi overbought", p.Overbought, 50, 100),
		checkRange("rsi oversold", p.Oversold, 0, 50),
		checkOrdered("rsi oversold", "overbought", p.Oversold, p.Overbought),
	)
}

func (p RSIParams) run(closes, _ []float64) []strategies.Trade {
	return strategies.RSI(closes, p.Period, p.Overbought, p.Oversold)
}

func (p MACDParams) validate() error { return p.validateAs("macd") }

func (p MACDParams) run(closes, _ []float64) []strategies.Trade {
	return strategies.MACD(closes, p.FastPeriod, p.SlowPeriod, p.SignalPeriod)
}

func (p VMACDParams) validate() error { return MACDParams(p).validateAs("vmacd") }

func (p VMACDParams) run(closes, volumes []float64) []strategies.Trade {
	return strategies.VMACD(closes, volumes, p.FastPeriod, p.SlowPeriod, p.SignalPeriod)
}

func (p MACDParams) validateAs(name string) error {
	return firstError(
		checkRange(name+" fast_period", p.FastPeriod, 1, 100),
		checkRange(name+" slow_period", p.SlowPeriod, 2, 200),
		checkRange(name+" signal_period", p.SignalPeriod, 1, 100),
		checkOrdered(name+" fast_period", "slow_period", p.FastPeriod, p.SlowPeriod),
	)
}

func checkRange[T int | float64](field string, value, lowest, highest T) error {
	if value < lowest || value > highest {
		return fmt.Errorf("%s must be between %v and %v", field, lowest, highest)
	}
	return nil
}

func checkOrdered[T int | float64](lowerField, upperField string, lower, upper T) error {
	if lower >= upper {
		return fmt.Errorf("%s must be less than %s", lowerField, upperField)
	}
	return nil
}

func firstError(errs ...error) error {
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}
