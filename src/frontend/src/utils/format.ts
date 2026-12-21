type Scales = readonly (readonly [size: number, suffix: string])[]

const LARGE_SCALES: Scales = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M']]
export const ACCOUNTING_SCALES: Scales = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]

export interface MetricFormat {
  multiplier: number
  prefix: string
  suffix: string
}

export const MetricFormats = {
  PLAIN:           { multiplier: 1,   prefix: '',  suffix: '' },
  DOLLAR:          { multiplier: 1,   prefix: '$', suffix: '' },
  PERCENT:         { multiplier: 1,   prefix: '',  suffix: '%' },
  // Ratios the API sends as fractions, e.g. 0.28 for 28%.
  PERCENT_DECIMAL: { multiplier: 100, prefix: '',  suffix: '%' },
} as const satisfies Record<string, MetricFormat>

// Two decimals, shortened with the largest scale suffix that fits.
export function abbreviate(value: number, scales: Scales): string {
  const scale = scales.find(([size]) => Math.abs(value) >= size)
  return scale ? `${(value / scale[0]).toFixed(2)}${scale[1]}` : value.toFixed(2)
}

export function formatMetric(value: number | null | undefined, format: MetricFormat): string {
  if (value == null) return '—'
  return `${format.prefix}${abbreviate(value * format.multiplier, LARGE_SCALES)}${format.suffix}`
}

// Parses YYYY-MM-DD as a local date. new Date('YYYY-MM-DD') reads it as UTC
// midnight, which renders as the previous day west of Greenwich.
export function parseIsoDate(dateStr: string): Date {
  const [year = 0, month = 1, day = 1] = dateStr.split('-').map(Number)
  return new Date(year, month - 1, day)
}

export const formatIsoDate = (dateStr: string) =>
  parseIsoDate(dateStr).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
