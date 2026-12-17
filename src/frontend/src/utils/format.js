const LARGE_SCALES = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M']]
export const ACCOUNTING_SCALES = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]

export const MetricFormat = Object.freeze({
  PLAIN:           { multiplier: 1,   prefix: '',  suffix: '' },
  DOLLAR:          { multiplier: 1,   prefix: '$', suffix: '' },
  PERCENT:         { multiplier: 1,   prefix: '',  suffix: '%' },
  // Ratios the API sends as fractions, e.g. 0.28 for 28%.
  PERCENT_DECIMAL: { multiplier: 100, prefix: '',  suffix: '%' },
})

// Two decimals, shortened with the largest scale suffix that fits.
export function abbreviate(value, scales) {
  const scale = scales.find(([size]) => Math.abs(value) >= size)
  return scale ? `${(value / scale[0]).toFixed(2)}${scale[1]}` : value.toFixed(2)
}

export function formatMetric(value, format) {
  if (value == null) return '—'
  return `${format.prefix}${abbreviate(value * format.multiplier, LARGE_SCALES)}${format.suffix}`
}

// Parses YYYY-MM-DD as a local date. new Date('YYYY-MM-DD') reads it as UTC
// midnight, which renders as the previous day west of Greenwich.
export function parseIsoDate(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number)
  return new Date(year, month - 1, day)
}

export const formatIsoDate = (dateStr) =>
  parseIsoDate(dateStr).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
