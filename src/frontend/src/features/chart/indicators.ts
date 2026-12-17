export type Series = (number | null)[]

export interface MacdPoint {
  macd: number | null
  signal: number | null
  histogram: number | null
}

export function calcSMA(closes: number[], period: number): Series {
  return closes.map((_, i) => {
    if (i < period - 1) return null
    let sum = 0
    for (let j = i - period + 1; j <= i; j++) sum += closes[j]
    return sum / period
  })
}

// Values before the first `period` closes are null.
function calcEMA(closes: number[], period: number): Series {
  const result: Series = new Array<number | null>(closes.length).fill(null)
  if (closes.length < period) return result
  let sum = 0
  for (let i = 0; i < period; i++) sum += closes[i]
  let previous = sum / period
  result[period - 1] = previous
  const k = 2 / (period + 1)
  for (let i = period; i < closes.length; i++) {
    previous = closes[i] * k + previous * (1 - k)
    result[i] = previous
  }
  return result
}

export function calcRSI(closes: number[], period = 14): Series {
  const result: Series = new Array<number | null>(closes.length).fill(null)
  if (closes.length <= period) return result
  let avgGain = 0, avgLoss = 0
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1]
    if (d > 0) avgGain += d; else avgLoss -= d
  }
  avgGain /= period
  avgLoss /= period
  const toRSI = (g: number, l: number) => l === 0 ? 100 : 100 - 100 / (1 + g / l)
  result[period] = toRSI(avgGain, avgLoss)
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1]
    const gain = d > 0 ? d : 0
    const loss = d < 0 ? -d : 0
    avgGain = (avgGain * (period - 1) + gain) / period
    avgLoss = (avgLoss * (period - 1) + loss) / period
    result[i] = toRSI(avgGain, avgLoss)
  }
  return result
}

function calcVWMA(closes: number[], volumes: number[], period: number): Series {
  return closes.map((_, i) => {
    if (i < period - 1) return null
    let sumPV = 0, sumV = 0
    for (let j = i - period + 1; j <= i; j++) {
      sumPV += closes[j] * volumes[j]
      sumV  += volumes[j]
    }
    return sumV === 0 ? null : sumPV / sumV
  })
}

// Pairs a MACD-style line (fast MA − slow MA) with its signal line, an EMA of
// the line seeded from its first `signal` valid values.
function macdSeries(fastMA: Series, slowMA: Series, signal: number): MacdPoint[] {
  const length = fastMA.length
  const macdLine: Series = fastMA.map((fast, i) => {
    const slow = slowMA[i]
    return fast != null && slow != null ? fast - slow : null
  })
  const firstValid = macdLine.findIndex((v) => v != null)
  if (firstValid === -1 || firstValid + signal > length) {
    return macdLine.map(() => ({ macd: null, signal: null, histogram: null }))
  }
  // A gap after the first value (a zero-volume VWMA window) counts as 0.
  const line = macdLine.map((v) => v ?? 0)
  const signalLine: Series = new Array<number | null>(length).fill(null)
  let seedSum = 0
  for (let i = firstValid; i < firstValid + signal; i++) seedSum += line[i]
  let previous = seedSum / signal
  signalLine[firstValid + signal - 1] = previous
  const k = 2 / (signal + 1)
  for (let i = firstValid + signal; i < length; i++) {
    previous = line[i] * k + previous * (1 - k)
    signalLine[i] = previous
  }
  return macdLine.map((macd, i) => {
    const signalValue = signalLine[i]
    return {
      macd,
      signal: signalValue,
      histogram: macd != null && signalValue != null ? macd - signalValue : null,
    }
  })
}

export function calcVMACD(closes: number[], volumes: number[], fast = 12, slow = 26, signal = 9): MacdPoint[] {
  return macdSeries(calcVWMA(closes, volumes, fast), calcVWMA(closes, volumes, slow), signal)
}

export function calcMACD(closes: number[], fast = 12, slow = 26, signal = 9): MacdPoint[] {
  return macdSeries(calcEMA(closes, fast), calcEMA(closes, slow), signal)
}
