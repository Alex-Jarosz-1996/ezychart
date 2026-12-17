import { getJSON } from './client'
import {
  candleResponseSchema,
  eodResponseSchema,
  financialsSchema,
  intradayResponseSchema,
  optionsChainSchema,
  quoteSchema,
  type ChartRange,
  type Interval,
} from './schemas'

export const fetchQuote = (symbol: string) => getJSON(`/quote/${symbol.toUpperCase()}`, quoteSchema)

export const fetchFinancials = (symbol: string) =>
  getJSON(`/financials/${symbol.toUpperCase()}`, financialsSchema)

export const fetchAll = (symbol: string) => Promise.all([fetchQuote(symbol), fetchFinancials(symbol)])

export const getEODChart = (symbol: string, range: ChartRange = '1y') =>
  getJSON(`/chart/eod/${symbol.toUpperCase()}?rng=${range}`, eodResponseSchema)

export const getCandlestickChart = (symbol: string, range: ChartRange = '1y') =>
  getJSON(`/chart/eod-candle/${symbol.toUpperCase()}?rng=${range}`, candleResponseSchema)

export const getIntradayChart = (symbol: string, interval: Interval = 'minute') =>
  getJSON(`/chart/intraday/${symbol.toUpperCase()}?interval=${interval}`, intradayResponseSchema)

export const fetchOptionsChain = (symbol: string, strikePrice: number | null = null) => {
  const query = strikePrice ? `?strike_price=${strikePrice}` : ''
  return getJSON(`/options/${symbol.toUpperCase()}${query}`, optionsChainSchema)
}
