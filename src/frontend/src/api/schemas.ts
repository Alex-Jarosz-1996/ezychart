import { z } from 'zod'

// Response shapes, as the backend and backtest service send them. Fields of our
// own contracts are checked strictly; values the backend passes through from
// Finnhub are kept tolerant, so one odd value cannot fail a whole response.

export const sessionSchema = z.object({ csrf_token: z.string() })

export const quoteSchema = z.object({
  symbol: z.string(),
  current: z.number().nullable(),
  high: z.number().nullable(),
  low: z.number().nullable(),
  open: z.number().nullable(),
  prev_close: z.number().nullable(),
})

const metricScalar = z.union([z.number(), z.string()])

// A quarterly series metric: its latest value and the period it is for.
const metricSeriesSchema = z.object({
  value: metricScalar.nullable().catch(null),
  asOf: z.string().nullable().catch(null),
})

const metricValueSchema = z.union([metricScalar, metricSeriesSchema, z.null()]).catch(null)

const lineItemSchema = z.object({
  label: z.string().optional().catch(undefined),
  concept: z.string().optional().catch(undefined),
  value: z.number().nullable().catch(null),
})

const lineItems = z.array(lineItemSchema).catch([]).default([])

export const REPORT_SECTIONS = ['balanceSheet', 'incomeStatement', 'cashFlowStatement'] as const

export const financialsSchema = z.object({
  symbol: z.string(),
  metrics: z.record(z.string(), z.record(z.string(), metricValueSchema)),
  reported: z.object({ balanceSheet: lineItems, incomeStatement: lineItems, cashFlowStatement: lineItems }),
})

export const CHART_RANGES = ['1w', '1m', '3m', '6m', '1y', '2y', 'max'] as const
export const INTERVALS = ['minute', 'hour'] as const
export const chartRangeSchema = z.enum(CHART_RANGES)
export const intervalSchema = z.enum(INTERVALS)

const eodPointSchema = z.object({ date: z.string(), price: z.number(), volume: z.number() })

const candleSchema = z.object({
  date: z.string(),
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
  volume: z.number(),
})

export const eodResponseSchema = z.object({ symbol: z.string(), range: chartRangeSchema, data: z.array(eodPointSchema) })
export const candleResponseSchema = z.object({ symbol: z.string(), range: chartRangeSchema, data: z.array(candleSchema) })
export const intradayResponseSchema = z.object({ symbol: z.string(), interval: intervalSchema, data: z.array(candleSchema) })

const optionsContractSchema = z.object({ ticker: z.string(), expiration_date: z.string() })

export const optionsChainSchema = z.object({
  symbol: z.string(),
  calls: z.array(optionsContractSchema),
  puts: z.array(optionsContractSchema),
})

export const STRATEGY_KEYS = ['sma', 'rsi', 'macd', 'vmacd'] as const

const tradeSchema = z.object({
  buy_date: z.string(),
  buy_price: z.number(),
  sell_date: z.string(),
  sell_price: z.number(),
  profit_pct: z.number(),
})

const signalSchema = z.object({ date: z.string(), type: z.enum(['buy', 'sell']), price: z.number() })

const strategyResultSchema = z.object({
  trades: z.array(tradeSchema),
  total_profit_pct: z.number(),
  signals: z.array(signalSchema),
})

export const backtestResponseSchema = z.object({
  // One entry per requested strategy, plus "combined" when several were run.
  results: z.record(z.string(), strategyResultSchema),
  buy_and_hold_pct: z.number(),
})

export type Session = z.infer<typeof sessionSchema>
export type Quote = z.infer<typeof quoteSchema>
export type MetricSeries = z.infer<typeof metricSeriesSchema>
export type MetricValue = z.infer<typeof metricValueSchema>
export type LineItem = z.infer<typeof lineItemSchema>
export type ReportSection = (typeof REPORT_SECTIONS)[number]
export type Financials = z.infer<typeof financialsSchema>
export type ChartRange = z.infer<typeof chartRangeSchema>
export type Interval = z.infer<typeof intervalSchema>
export type EodPoint = z.infer<typeof eodPointSchema>
export type Candle = z.infer<typeof candleSchema>
export type EodResponse = z.infer<typeof eodResponseSchema>
export type CandleResponse = z.infer<typeof candleResponseSchema>
export type IntradayResponse = z.infer<typeof intradayResponseSchema>
export type OptionsContract = z.infer<typeof optionsContractSchema>
export type OptionsChainResponse = z.infer<typeof optionsChainSchema>
export type StrategyKey = (typeof STRATEGY_KEYS)[number]
export type Trade = z.infer<typeof tradeSchema>
export type Signal = z.infer<typeof signalSchema>
export type StrategyResult = z.infer<typeof strategyResultSchema>
export type BacktestResponse = z.infer<typeof backtestResponseSchema>

// Request shapes.

export interface PricePoint {
  date: string
  close: number
  volume: number
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}
