export interface Scale {
  min: number
  max: number
  ticks: number[]
}

export function niceScale(dataMin: number, dataMax: number, targetTicks = 10): Scale {
  if (!Number.isFinite(dataMin) || !Number.isFinite(dataMax) || dataMin === dataMax) {
    const mid = dataMin || 0
    return { min: mid * 0.9, max: mid * 1.1, ticks: [] }
  }
  const range = dataMax - dataMin
  const rawStep = range / (targetTicks - 1)
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)))
  const normalized = rawStep / magnitude
  const niceStep = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10
  const step = niceStep * magnitude
  const min = Math.floor(dataMin / step) * step
  const max = Math.ceil(dataMax / step) * step
  const ticks: number[] = []
  for (let v = min; v <= max + step * 0.001; v += step) {
    ticks.push(Math.round(v * 1e8) / 1e8)
  }
  return { min, max, ticks }
}

export const CHART_MARGIN = { top: 4, right: 16, left: 0, bottom: 0 }
export const Y_AXIS_WIDTH = 60
export const AXIS_TICK_STYLE = { fontSize: 11, fill: 'var(--text-secondary)' }
export const TOOLTIP_CONTENT_STYLE = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  fontSize: 12,
}

export const formatWholeDollars = (value: number) => `$${value.toFixed(0)}`
export const formatDollars = (value: unknown) => `$${Number(value).toFixed(2)}`
