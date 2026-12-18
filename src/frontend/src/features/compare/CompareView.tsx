import { useQueries } from '@tanstack/react-query'
import { errorMessage, financialsQuery, quoteQuery } from '../../api'
import { EmptyNotice } from '../../components/Notice'
import { CompareSearchBar } from './CompareSearchBar'
import { CompareTable, type CompareEntry } from './CompareTable'

const MAX_COMPARE = 10

interface Props {
  tickers: string[]
  onTickersChange: (tickers: string[]) => void
}

// Each ticker's quote and financials, loaded in parallel and shared with the Ticker tab.
function useCompareData(tickers: string[]): Record<string, CompareEntry> {
  const quotes = useQueries({ queries: tickers.map(quoteQuery) })
  const financials = useQueries({ queries: tickers.map(financialsQuery) })
  return Object.fromEntries(tickers.map((symbol, i): [string, CompareEntry] => {
    const [quote, financial] = [quotes[i], financials[i]]
    const error = quote?.error ?? financial?.error
    if (error) return [symbol, { error: errorMessage(error) }]
    const entry = quote?.data && financial?.data ? { quote: quote.data, financials: financial.data } : null
    return [symbol, entry]
  }))
}

export function CompareView({ tickers, onTickersChange }: Props) {
  const data = useCompareData(tickers)

  const handleAdd = (symbol: string) => {
    if (tickers.includes(symbol) || tickers.length >= MAX_COMPARE) return
    onTickersChange([...tickers, symbol])
  }

  const handleRemove = (symbol: string) => onTickersChange(tickers.filter((s) => s !== symbol))

  return (
    <>
      <CompareSearchBar onAdd={handleAdd} count={tickers.length} max={MAX_COMPARE} />
      {tickers.length === 0
        ? <EmptyNotice>Add up to {MAX_COMPARE} tickers to compare them.</EmptyNotice>
        : <CompareTable tickers={tickers} data={data} onRemove={handleRemove} />}
    </>
  )
}
