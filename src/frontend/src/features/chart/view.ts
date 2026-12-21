import { z } from 'zod'
import { chartRangeSchema, intervalSchema } from '../../api'
import { INDICATOR_KEYS, type IndicatorKey } from './indicatorConfig'

export const MODES = ['eod', 'intraday'] as const
export const CHART_STYLES = ['line', 'candlestick'] as const

// What the chart shows, as it lives in the URL. A missing or unknown value
// falls back to its default, so any link still opens a chart.
export const chartViewSchema = z.object({
  mode: z.enum(MODES).default('eod').catch('eod'),
  style: z.enum(CHART_STYLES).default('line').catch('line'),
  range: chartRangeSchema.default('1y').catch('1y'),
  interval: intervalSchema.default('minute').catch('minute'),
  // Comma-separated, like the compare list.
  indicators: z.string().default('').catch(''),
})

export type Mode = (typeof MODES)[number]
export type ChartStyle = (typeof CHART_STYLES)[number]
export type ChartView = z.infer<typeof chartViewSchema>

export const DEFAULT_CHART_VIEW: ChartView = chartViewSchema.parse({})

const isIndicatorKey = (value: string): value is IndicatorKey => (INDICATOR_KEYS as readonly string[]).includes(value)

export const parseIndicators = (indicators: string): ReadonlySet<IndicatorKey> =>
  new Set(indicators.split(',').filter(isIndicatorKey))

// In a fixed order, so the same selection always makes the same URL.
export const formatIndicators = (active: ReadonlySet<IndicatorKey>) =>
  INDICATOR_KEYS.filter((key) => active.has(key)).join(',')
