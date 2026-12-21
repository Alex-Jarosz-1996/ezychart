import { queryOptions } from '@tanstack/react-query'
import { fetchFinancials, fetchOptionsChain, fetchQuote, getCandlestickChart } from './market'
import type { ChartRange } from './schemas'
import { getSession } from './session'

// Queries more than one feature reads, so they share one cache entry.

export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: () => getSession(),
  staleTime: Infinity,
})

export const quoteQuery = (symbol: string) =>
  queryOptions({ queryKey: ['quote', symbol], queryFn: () => fetchQuote(symbol) })

export const financialsQuery = (symbol: string) =>
  queryOptions({ queryKey: ['financials', symbol], queryFn: () => fetchFinancials(symbol) })

export const candlesQuery = (symbol: string, range: ChartRange) =>
  queryOptions({ queryKey: ['candles', symbol, range], queryFn: () => getCandlestickChart(symbol, range) })

export const optionsChainQuery = (symbol: string, strike: number | null) =>
  queryOptions({ queryKey: ['options', symbol, strike], queryFn: () => fetchOptionsChain(symbol, strike) })
