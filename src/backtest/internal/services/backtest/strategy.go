package backtest

import (
	"errors"
	"fmt"

	"backtest/internal/models"
	"backtest/internal/services/strategy"
)

// configured is one trading strategy set up from a backtest request.
type configured interface {
	validate() error
	run(closes, volumes []float64) []strategy.Trade
}

const (
	defaultMACDFast   = 12
	defaultMACDSlow   = 26
	defaultMACDSignal = 9
)

// builders configures each named strategy from the request, falling back to
// its defaults when the caller sent no params for it. Read-only after init.
var builders = map[string]func(models.StrategyParams) configured{
	"sma": func(p models.StrategyParams) configured {
		return sma(orDefault(p.SMA, models.SMAParams{ShortPeriod: 20, LongPeriod: 50}))
	},
	"rsi": func(p models.StrategyParams) configured {
		return rsi(orDefault(p.RSI, models.RSIParams{Period: 14, Overbought: 70, Oversold: 30}))
	},
	"macd": func(p models.StrategyParams) configured {
		return macd(orDefault(p.MACD, defaultMACD()))
	},
	"vmacd": func(p models.StrategyParams) configured {
		return vmacd(orDefault(p.VMACD, models.VMACDParams(defaultMACD())))
	},
}

var errUnknownStrategy = errors.New("unknown strategy")

func defaultMACD() models.MACDParams {
	return models.MACDParams{FastPeriod: defaultMACDFast, SlowPeriod: defaultMACDSlow, SignalPeriod: defaultMACDSignal}
}

// resolveStrategies builds and validates every strategy named in the request.
func resolveStrategies(names []string, params models.StrategyParams) ([]configured, error) {
	resolved := make([]configured, 0, len(names))
	for _, name := range names {
		build, ok := builders[name]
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

type (
	sma   models.SMAParams
	rsi   models.RSIParams
	macd  models.MACDParams
	vmacd models.VMACDParams
)

func (p sma) validate() error {
	return firstError(
		checkRange("sma short_period", p.ShortPeriod, 1, 200),
		checkRange("sma long_period", p.LongPeriod, 1, 500),
		checkOrdered("sma short_period", "long_period", p.ShortPeriod, p.LongPeriod),
	)
}

func (p sma) run(closes, _ []float64) []strategy.Trade {
	return strategy.SMA(closes, p.ShortPeriod, p.LongPeriod)
}

func (p rsi) validate() error {
	return firstError(
		checkRange("rsi period", p.Period, 2, 100),
		checkRange("rsi overbought", p.Overbought, 50, 100),
		checkRange("rsi oversold", p.Oversold, 0, 50),
		checkOrdered("rsi oversold", "overbought", p.Oversold, p.Overbought),
	)
}

func (p rsi) run(closes, _ []float64) []strategy.Trade {
	return strategy.RSI(closes, p.Period, p.Overbought, p.Oversold)
}

func (p macd) validate() error { return validateMACD("macd", models.MACDParams(p)) }

func (p macd) run(closes, _ []float64) []strategy.Trade {
	return strategy.MACD(closes, p.FastPeriod, p.SlowPeriod, p.SignalPeriod)
}

func (p vmacd) validate() error { return validateMACD("vmacd", models.MACDParams(p)) }

func (p vmacd) run(closes, volumes []float64) []strategy.Trade {
	return strategy.VMACD(closes, volumes, p.FastPeriod, p.SlowPeriod, p.SignalPeriod)
}

func validateMACD(name string, p models.MACDParams) error {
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
