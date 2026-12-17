import type { Financials, LineItem, ReportSection } from '../../api'
import { ACCOUNTING_SCALES, abbreviate } from '../../utils/format'
import { FilterableTable, type Row } from './FilterableTable'

const SECTIONS: [ReportSection, string][] = [
  ['balanceSheet', 'Balance Sheet'],
  ['incomeStatement', 'Income Statement'],
  ['cashFlowStatement', 'Cash Flow Statement'],
]

function toRows(lineItems: LineItem[]): Row[] {
  return lineItems.map((item) => {
    const label = item.label || item.concept || ''
    return { key: label, label, value: item.value == null ? '—' : abbreviate(item.value, ACCOUNTING_SCALES) }
  })
}

export function ReportedFinancials({ reported }: { reported: Financials['reported'] }) {
  return SECTIONS.map(([section, title]) => (
    <FilterableTable key={section} title={title} rows={toRows(reported[section])} />
  ))
}
