import { z } from 'zod'
import { chartRangeSchema, intervalSchema } from '../../api'

export const MODES = ['eod', 'intraday'] as const
export const CHART_STYLES = ['line', 'candlestick'] as const

// What the chart shows, as it lives in the URL. A missing or unknown value
// falls back to its default, so any link still opens a chart.
export const chartViewSchema = z.object({
  mode: z.enum(MODES).default('eod').catch('eod'),
  style: z.enum(CHART_STYLES).default('line').catch('line'),
  range: chartRangeSchema.default('1y').catch('1y'),
  interval: intervalSchema.default('minute').catch('minute'),
})

export type Mode = (typeof MODES)[number]
export type ChartStyle = (typeof CHART_STYLES)[number]
export type ChartView = z.infer<typeof chartViewSchema>

export const DEFAULT_CHART_VIEW: ChartView = chartViewSchema.parse({})
