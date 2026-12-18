import type { ChartRange, Interval } from '../../api'
import { parseIsoDate } from '../../utils/format'
import type { ChartRow } from './series'
import type { Mode } from './view'

const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3600

export function fmtTooltipLabel(dateStr: string, mode: Mode) {
  const d = new Date(dateStr)
  if (mode === 'eod')
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

export function fmtEodTick(dateStr: string, range: ChartRange) {
  const date = parseIsoDate(dateStr)
  const month = date.toLocaleDateString(undefined, { month: 'short' })
  const year = String(date.getFullYear()).slice(2)
  if (range === '1m') return String(date.getDate())
  if (range === '3m' || range === '6m') return date.getMonth() === 0 ? `${month} '${year}` : month
  return `${month} '${year}`
}

export function getEodTicks(rows: ChartRow[], range: ChartRange): string[] {
  const dates = rows.map((d) => d.date)
  if (range === '1w') return dates
  if (range === '1m') return dates.filter((_, i) => i % 5 === 0)
  const firstOfPeriod = (monthTest: (monthIdx: number) => boolean) => {
    const seen = new Set<string>()
    return dates.filter((dateStr) => {
      const [y, m = 1] = dateStr.split('-').map(Number)
      const monthIdx = m - 1
      if (!monthTest(monthIdx)) return false
      const key = `${y}-${monthIdx}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  if (range === '3m' || range === '6m') return firstOfPeriod(() => true)
  if (range === '1y')                   return firstOfPeriod((m) => m % 2 === 0)
  if (range === '2y')                   return firstOfPeriod((m) => m % 4 === 0)
  return firstOfPeriod((m) => m === 0 || m === 6)
}

export function getIntradayTicks(rows: ChartRow[], interval: Interval): string[] {
  const seen = new Set<string>()
  return rows.map((d) => d.date).filter((dateStr) => {
    const dt = new Date(dateStr)
    const key = interval === 'minute'
      ? `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`
      : `${dt.getFullYear()}-${dt.getMonth()}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function fmtIntradayTick(dateStr: string, interval: Interval) {
  const dt = new Date(dateStr)
  if (interval === 'minute')
    return dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  const month = dt.toLocaleDateString(undefined, { month: 'short' })
  return `${month} '${String(dt.getFullYear()).slice(2)}`
}

export function fmtAge(timestamp: number) {
  const secs = Math.floor((Date.now() - timestamp) / 1000)
  if (secs < SECONDS_PER_MINUTE) return 'just now'
  if (secs < SECONDS_PER_HOUR) return `${Math.floor(secs / SECONDS_PER_MINUTE)}m ago`
  return `${Math.floor(secs / SECONDS_PER_HOUR)}h ago`
}
