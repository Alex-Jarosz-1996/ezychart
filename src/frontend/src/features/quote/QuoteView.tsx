import { useQuery } from '@tanstack/react-query'
import { errorMessage, financialsQuery, quoteQuery } from '../../api'
import { ErrorNotice } from '../../components/Notice'
import { MetricsGroup } from './MetricsGroup'
import { QuoteCard } from './QuoteCard'
import { ReportedFinancials } from './ReportedFinancials'
import { SkeletonMetricsGroup, SkeletonQuoteCard } from './Skeleton'

const GROUP_LABELS: Record<string, string | undefined> = {
  valuation: 'Valuation',
  returns: 'Returns',
  margins: 'Margins',
  ratios: 'Liquidity Ratios',
  debt: 'Debt',
  equity: 'Equity',
  ev: 'Enterprise Value',
  cashFlow: 'Cash Flow',
}

// One ticker's quote and financials, shown together once both have arrived.
export function QuoteView({ symbol }: { symbol: string }) {
  const quote = useQuery(quoteQuery(symbol))
  const financials = useQuery(financialsQuery(symbol))

  const error = quote.error ?? financials.error
  if (error) return <ErrorNotice>{errorMessage(error)}</ErrorNotice>

  if (!quote.data || !financials.data) {
    return (
      <>
        <SkeletonQuoteCard />
        <SkeletonMetricsGroup rows={5} />
        <SkeletonMetricsGroup rows={4} />
        <SkeletonMetricsGroup rows={6} />
      </>
    )
  }

  return (
    <>
      <QuoteCard quote={quote.data} />
      {Object.entries(financials.data.metrics).map(([group, data]) => (
        <MetricsGroup key={group} title={GROUP_LABELS[group] ?? group} data={data} />
      ))}
      <ReportedFinancials reported={financials.data.reported} />
    </>
  )
}
