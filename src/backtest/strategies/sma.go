package strategies

// Trade is a completed buy/sell pair represented as indices into the prices slice.
type Trade struct {
	BuyIdx  int
	SellIdx int
}

// SMA runs a simple moving average crossover strategy on closing prices.
// A position is opened when the short MA crosses above the long MA, and
// closed when it crosses back below. Only one position is held at a time.
func SMA(closes []float64, shortPeriod, longPeriod int) []Trade {
	if shortPeriod <= 0 || longPeriod <= 0 || shortPeriod >= longPeriod || longPeriod > len(closes) {
		return []Trade{}
	}

	// Start at longPeriod so both MAs have a full window for prev and curr.
	return crossovers(movingAverage(closes, shortPeriod), movingAverage(closes, longPeriod), longPeriod)
}

// movingAverage returns the simple average of the period bars ending at each
// index; indices before the first full window are 0.
func movingAverage(closes []float64, period int) []float64 {
	out := make([]float64, len(closes))
	for i := period - 1; i < len(closes); i++ {
		sum := 0.0
		for j := i - period + 1; j <= i; j++ {
			sum += closes[j]
		}
		out[i] = sum / float64(period)
	}
	return out
}
