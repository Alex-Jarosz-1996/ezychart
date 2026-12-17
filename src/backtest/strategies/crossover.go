package strategies

// crossovers opens a position when line crosses above signal and closes it when
// line crosses back below, scanning from index start (which must be at least 1
// so the previous bar exists). Only one position is held at a time.
func crossovers(line, signal []float64, start int) []Trade {
	var trades []Trade
	inPosition := false
	buyIdx := 0

	for i := start; i < len(line); i++ {
		crossedAbove := line[i-1] <= signal[i-1] && line[i] > signal[i]
		crossedBelow := line[i-1] >= signal[i-1] && line[i] < signal[i]

		if !inPosition && crossedAbove {
			buyIdx = i
			inPosition = true
		} else if inPosition && crossedBelow {
			trades = append(trades, Trade{BuyIdx: buyIdx, SellIdx: i})
			inPosition = false
		}
	}

	return trades
}

// macdCrossovers trades crossovers of the MACD line (fastMA − slowMA) against
// its signal line, an EMA of the MACD line over signalPeriod bars.
func macdCrossovers(fastMA, slowMA []float64, slowPeriod, signalPeriod int) []Trade {
	firstValid := slowPeriod - 1
	macdLine := make([]float64, len(fastMA))
	for i := firstValid; i < len(fastMA); i++ {
		macdLine[i] = fastMA[i] - slowMA[i]
	}

	signalLine := emaFrom(macdLine, firstValid, signalPeriod)
	return crossovers(macdLine, signalLine, firstValid+signalPeriod)
}
