import { ACCOUNTING_SCALES, abbreviate } from '../../utils/format.js'
import FilterableTable from './FilterableTable.jsx'

const SECTIONS = [
  ['balanceSheet', 'Balance Sheet'],
  ['incomeStatement', 'Income Statement'],
  ['cashFlowStatement', 'Cash Flow Statement'],
]

function toRows(lineItems) {
  return lineItems.map((item) => {
    const label = item.label || item.concept
    return { key: label, label, value: item.value == null ? '—' : abbreviate(item.value, ACCOUNTING_SCALES) }
  })
}

export default function ReportedFinancials({ reported }) {
  return SECTIONS.map(([section, title]) => (
    <FilterableTable key={section} title={title} rows={toRows(reported[section])} />
  ))
}
