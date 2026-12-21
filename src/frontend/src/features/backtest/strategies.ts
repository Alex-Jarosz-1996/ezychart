import { z } from 'zod'
import { STRATEGY_KEYS, type StrategyKey } from '../../api'

export interface Field {
  name: string
  label: string
  min: number
  max: number
  initial: number
  whole: boolean
}

export interface Strategy {
  title: string
  fields: Field[]
  // The pair whose first value must stay below the second.
  ordered: [lower: string, upper: string]
}

export type Params = Record<StrategyKey, Record<string, number>>

// Limits as the backtest service enforces them (src/backtest/internal/services/backtest).
const MACD_FIELDS: Field[] = [
  { name: 'fast_period',   label: 'Fast',   min: 1, max: 100, initial: 12, whole: true },
  { name: 'slow_period',   label: 'Slow',   min: 2, max: 200, initial: 26, whole: true },
  { name: 'signal_period', label: 'Signal', min: 1, max: 100, initial: 9,  whole: true },
]

export const STRATEGIES: Record<StrategyKey, Strategy> = {
  sma: {
    title: 'SMA Periods',
    fields: [
      { name: 'short_period', label: 'Short', min: 1, max: 200, initial: 20, whole: true },
      { name: 'long_period',  label: 'Long',  min: 1, max: 500, initial: 50, whole: true },
    ],
    ordered: ['short_period', 'long_period'],
  },
  rsi: {
    title: 'RSI Settings',
    fields: [
      { name: 'period',     label: 'Period',     min: 2,  max: 100, initial: 14, whole: true },
      { name: 'overbought', label: 'Overbought', min: 50, max: 100, initial: 70, whole: false },
      { name: 'oversold',   label: 'Oversold',   min: 0,  max: 50,  initial: 30, whole: false },
    ],
    ordered: ['oversold', 'overbought'],
  },
  macd:  { title: 'MACD Periods',  fields: MACD_FIELDS, ordered: ['fast_period', 'slow_period'] },
  vmacd: { title: 'VMACD Periods', fields: MACD_FIELDS, ordered: ['fast_period', 'slow_period'] },
}

const initialValues = (fields: Field[]) => Object.fromEntries(fields.map(({ name, initial }) => [name, initial]))

export const DEFAULT_INVESTMENT = 10_000

function numberField({ label, min, max, whole }: Field) {
  const outOfRange = `${label} must be between ${min} and ${max}`
  const value = z.number({ error: `${label} must be a number` }).min(min, outOfRange).max(max, outOfRange)
  return whole ? value.int(`${label} must be a whole number`) : value
}

function strategySchema({ fields, ordered: [lower, upper] }: Strategy) {
  const labelOf = (name: string) => fields.find((f) => f.name === name)?.label ?? name
  return z
    .object(Object.fromEntries(fields.map((field) => [field.name, numberField(field)])))
    .refine((values) => (values[lower] ?? 0) < (values[upper] ?? 0), {
      path: [lower],
      message: `${labelOf(lower)} must be less than ${labelOf(upper)}`,
    })
}

export const backtestFormSchema = z
  .object({
    strategies: z.array(z.enum(STRATEGY_KEYS)).min(1),
    // Each selected strategy's settings are checked below; the rest are kept but ignored.
    params: z.custom<Params>(),
    initialInvestment: z.number({ error: 'Amount must be a number' }).min(1, 'Amount must be at least $1'),
  })
  .superRefine(({ strategies, params }, ctx) => {
    for (const key of strategies) {
      const result = strategySchema(STRATEGIES[key]).safeParse(params[key])
      for (const issue of result.error?.issues ?? []) {
        ctx.addIssue({ code: 'custom', path: ['params', key, ...issue.path], message: issue.message })
      }
    }
  })

export type BacktestFormValues = z.infer<typeof backtestFormSchema>

export const INITIAL_VALUES: BacktestFormValues = {
  strategies: ['sma'],
  params: {
    sma: initialValues(STRATEGIES.sma.fields),
    rsi: initialValues(STRATEGIES.rsi.fields),
    macd: initialValues(STRATEGIES.macd.fields),
    vmacd: initialValues(STRATEGIES.vmacd.fields),
  },
  initialInvestment: DEFAULT_INVESTMENT,
}
