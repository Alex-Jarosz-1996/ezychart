export type IndicatorKey = 'sma20' | 'sma50' | 'rsi' | 'macd' | 'vmacd'
export type MacdKey = 'macd' | 'vmacd'

export const INDICATORS: Record<IndicatorKey, { label: string; color: string }> = {
  sma20: { label: 'SMA 20', color: 'var(--chart-sma20)' },
  sma50: { label: 'SMA 50', color: 'var(--chart-sma50)' },
  rsi:   { label: 'RSI',    color: 'var(--chart-rsi)' },
  macd:  { label: 'MACD',   color: 'var(--chart-macd)' },
  vmacd: { label: 'VMACD',  color: 'var(--chart-vmacd)' },
}
export const INDICATOR_KEYS = ['sma20', 'sma50', 'rsi', 'macd', 'vmacd'] as const
export const PRICE_OVERLAYS = ['sma20', 'sma50'] as const
export const MACD_PANELS: MacdKey[] = ['macd', 'vmacd']
// Stacked below the price chart in this order; only the lowest shows dates.
export const SUB_PANELS = ['rsi', 'macd', 'vmacd'] as const

export const lineProps = { type: 'monotone', dot: false, isAnimationActive: false, connectNulls: false, strokeWidth: 1.5 } as const
