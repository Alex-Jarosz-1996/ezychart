import { queryOptions } from '@tanstack/react-query'
import { getCandlestickChart, getEODChart, getIntradayChart, type ChartRange, type Interval } from '../../api'
import { calcMACD, calcRSI, calcSMA, calcVMACD } from './indicators'
import type { ChartStyle, ChartView, Mode } from './view'

// Every row carries the price the line chart and the indicators use: the EOD
// price, or a candle's close.
export interface PriceRow {
  date: string
  price: number
  volume: number
}

export interface OhlcRow extends PriceRow {
  open: number
  high: number
  low: number
  close: number
}

export type Series = { kind: 'eod'; rows: PriceRow[] } | { kind: 'ohlc'; rows: OhlcRow[] }

export interface ChartRow extends PriceRow {
  sma20: number | null
  sma50: number | null
  rsi: number | null
  macdLine: number | null
  macdSignal: number | null
  macdHistogram: number | null
  vmacdLine: number | null
  vmacdSignal: number | null
  vmacdHistogram: number | null
}

const byDate = <T extends { date: string }>(rows: T[]) => [...rows].sort((a, b) => a.date.localeCompare(b.date))

export async function fetchSeries(
  symbol: string,
  mode: Mode,
  chartStyle: ChartStyle,
  range: ChartRange,
  interval: Interval,
): Promise<Series> {
  if (mode === 'eod' && chartStyle === 'line') {
    const { data } = await getEODChart(symbol, range)
    return { kind: 'eod', rows: byDate(data) }
  }
  const { data } = mode === 'eod'
    ? await getCandlestickChart(symbol, range)
    : await getIntradayChart(symbol, interval)
  return { kind: 'ohlc', rows: byDate(data).map((candle) => ({ ...candle, price: candle.close })) }
}

export const seriesQuery = (symbol: string, { mode, style, range, interval }: ChartView) =>
  queryOptions({
    queryKey: ['chart', symbol, mode, style, range, interval],
    queryFn: () => fetchSeries(symbol, mode, style, range, interval),
  })

export function toChartRows({ rows }: Series): ChartRow[] {
  if (!rows.length) return []
  const closes  = rows.map((d) => d.price)
  const volumes = rows.map((d) => d.volume ?? 0)
  const sma20 = calcSMA(closes, 20)
  const sma50 = calcSMA(closes, 50)
  const rsi   = calcRSI(closes, 14)
  const macd  = calcMACD(closes)
  const vmacd = calcVMACD(closes, volumes)
  return rows.map((d, i) => ({
    ...d,
    sma20: sma20[i],
    sma50: sma50[i],
    rsi:   rsi[i],
    macdLine:       macd[i].macd,
    macdSignal:     macd[i].signal,
    macdHistogram:  macd[i].histogram,
    vmacdLine:      vmacd[i].macd,
    vmacdSignal:    vmacd[i].signal,
    vmacdHistogram: vmacd[i].histogram,
  }))
}
