import { MetricFormat, formatMetric } from '../../utils/format.js'
import FilterableTable from './FilterableTable.jsx'

const { PLAIN, DOLLAR, PERCENT, PERCENT_DECIMAL } = MetricFormat

const METRICS = {
  '52WeekHigh':            { label: '52-Week High',                  format: DOLLAR },
  '52WeekLow':             { label: '52-Week Low',                   format: DOLLAR },
  marketCap:               { label: 'Market Cap',                    format: DOLLAR },
  dividendYieldTTM:        { label: 'Dividend Yield (TTM)',          format: PERCENT },
  dividendPerShareTTM:     { label: 'Dividend Per Share (TTM)',      format: DOLLAR },
  epsGrowthTTMYoy:         { label: 'EPS Growth TTM YoY',            format: PERCENT },
  peTTM:                   { label: 'P/E (TTM)',                     format: PLAIN },
  psTTM:                   { label: 'P/S (TTM)',                     format: PLAIN },
  pb:                      { label: 'P/B',                           format: PLAIN },
  eps:                     { label: 'EPS',                           format: DOLLAR },
  roaTTM:                  { label: 'ROA (TTM)',                     format: PERCENT_DECIMAL },
  roeTTM:                  { label: 'ROE (TTM)',                     format: PERCENT_DECIMAL },
  roicTTM:                 { label: 'ROIC (TTM)',                    format: PERCENT_DECIMAL },
  rotcTTM:                 { label: 'ROTC (TTM)',                    format: PERCENT_DECIMAL },
  grossMarginTTM:          { label: 'Gross Margin (TTM)',            format: PERCENT },
  netProfitMarginTTM:      { label: 'Net Profit Margin (TTM)',       format: PERCENT },
  operatingMarginTTM:      { label: 'Operating Margin (TTM)',        format: PERCENT },
  pretaxMarginTTM:         { label: 'Pretax Margin (TTM)',           format: PERCENT },
  currentRatio:            { label: 'Current Ratio',                 format: PLAIN },
  quickRatio:              { label: 'Quick Ratio',                   format: PLAIN },
  totalDebtToEquity:       { label: 'Total Debt / Equity',           format: PLAIN },
  totalDebtToTotalAsset:   { label: 'Total Debt / Total Assets',     format: PLAIN },
  totalDebtToTotalCapital: { label: 'Total Debt / Total Capital',    format: PLAIN },
  bookValue:               { label: 'Book Value',                    format: DOLLAR },
  ebitPerShare:            { label: 'EBIT Per Share',                format: DOLLAR },
  ebitdPerShareTTM:        { label: 'EBITD Per Share (TTM)',         format: DOLLAR },
  bookValuePerShareAnnual: { label: 'Book Value Per Share (Annual)', format: DOLLAR },
  cashPerShareAnnual:      { label: 'Cash Per Share (Annual)',       format: DOLLAR },
  enterpriseValue:         { label: 'Enterprise Value',              format: DOLLAR },
  evEbitdaTTM:             { label: 'EV / EBITDA (TTM)',             format: PLAIN },
  evRevenueTTM:            { label: 'EV / Revenue (TTM)',            format: PLAIN },
  evFreeCashFlowTTM:       { label: 'EV / Free Cash Flow (TTM)',     format: PLAIN },
  cashFlowPerShareAnnual:  { label: 'Cash Flow Per Share (Annual)',  format: DOLLAR },
  fcfPerShareTTM:          { label: 'FCF Per Share (TTM)',           format: DOLLAR },
  pfcfTTM:                 { label: 'P/FCF (TTM)',                   format: PLAIN },
  pcfShareTTM:             { label: 'P/CF Per Share (TTM)',          format: PLAIN },
  pfcfShareTTM:            { label: 'P/FCF Per Share (TTM)',         format: PLAIN },
}

const UNKNOWN_METRIC = { format: PLAIN }

// The API sends a metric either as a plain number or, for quarterly series, as
// { value, asOf }.
const isSeries = (raw) => typeof raw === 'object' && 'value' in raw

const isPresent = (raw) => raw != null && !(isSeries(raw) && raw.value === null)

function formatValue(raw, format) {
  const value = isSeries(raw) ? raw.value : raw
  if (value == null) return '—'
  const formatted = typeof value === 'number' ? formatMetric(value, format) : String(value)
  return isSeries(raw) && raw.asOf ? `${formatted} (${raw.asOf})` : formatted
}

export default function MetricsGroup({ title, data }) {
  const rows = Object.entries(data)
    .filter(([, raw]) => isPresent(raw))
    .map(([key, raw]) => {
      const { label = key, format } = METRICS[key] ?? UNKNOWN_METRIC
      return { key, label, value: formatValue(raw, format) }
    })
  return <FilterableTable title={title} rows={rows} />
}
