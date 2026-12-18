import { getRouteApi } from '@tanstack/react-router'
import { CompareView } from '../features/compare/CompareView'
import { formatTickers, parseTickers, saveCompareList } from '../features/compare/storage'

const route = getRouteApi('/app/compare')

export function ComparePage() {
  const { tickers } = route.useSearch()
  const navigate = route.useNavigate()

  const handleTickersChange = (next: string[]) => {
    saveCompareList(next)
    void navigate({ search: { tickers: formatTickers(next) } })
  }

  return <CompareView tickers={parseTickers(tickers)} onTickersChange={handleTickersChange} />
}
