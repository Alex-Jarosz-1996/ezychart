import { vi } from 'vitest'
import * as market from '../../api/market'
import { fetchSeries, toChartRows } from './series'
import { makeCandle } from '../../test/factories'

const SMA_PERIOD = 20

const candles = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    makeCandle({ date: `2024-01-${String(i + 1).padStart(2, '0')}`, close: 100 + i, volume: 1000 }))

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('fetchSeries', () => {
  it('prices candles at their close, in date order', async () => {
    vi.spyOn(market, 'getCandlestickChart').mockResolvedValue({
      symbol: 'AAPL',
      range: '1y',
      data: [makeCandle({ date: '2024-01-02', close: 11 }), makeCandle({ date: '2024-01-01', close: 10 })],
    })

    const series = await fetchSeries('AAPL', 'eod', 'candlestick', '1y', 'minute')

    expect(series.kind).toBe('ohlc')
    expect(series.rows.map((r) => [r.date, r.price])).toEqual([['2024-01-01', 10], ['2024-01-02', 11]])
  })

  it('uses the EOD line endpoint for the line chart', async () => {
    const eod = vi.spyOn(market, 'getEODChart').mockResolvedValue({ symbol: 'AAPL', range: '1m', data: [] })

    const series = await fetchSeries('AAPL', 'eod', 'line', '1m', 'minute')

    expect(eod).toHaveBeenCalledWith('AAPL', '1m')
    expect(series).toEqual({ kind: 'eod', rows: [] })
  })
})

describe('toChartRows', () => {
  // The candle view used to read a `price` field candles do not have, so its
  // RSI and MACD panels were computed from undefined and drew nothing.
  it('computes indicators for candles from their closes', async () => {
    vi.spyOn(market, 'getCandlestickChart').mockResolvedValue({ symbol: 'AAPL', range: '1y', data: candles(30) })
    const series = await fetchSeries('AAPL', 'eod', 'candlestick', '1y', 'minute')

    const rows = toChartRows(series)

    const firstWindow = rows.slice(0, SMA_PERIOD).map((r) => r.price)
    expect(rows[SMA_PERIOD - 1].sma20).toBeCloseTo(firstWindow.reduce((a, b) => a + b) / SMA_PERIOD)
    expect(rows.at(-1)?.rsi).toBe(100) // closes only rise
  })

  it('returns no rows for an empty series', () => {
    expect(toChartRows({ kind: 'eod', rows: [] })).toEqual([])
  })
})
