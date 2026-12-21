import { getRouteApi } from '@tanstack/react-router'
import { EmptyNotice } from '../components/Notice'
import { SearchBar } from '../components/SearchBar'
import { StockChart } from '../features/chart/StockChart'

const route = getRouteApi('/app/chart/{-$symbol}')

export function ChartPage() {
  const { symbol } = route.useParams()
  const view = route.useSearch()
  const navigate = route.useNavigate()

  return (
    <>
      <SearchBar defaultValue={symbol} onSearch={(next) => void navigate({ to: '/chart/{-$symbol}', params: { symbol: next }, search: view })} />
      {symbol
        ? <StockChart symbol={symbol.toUpperCase()} view={view} onViewChange={(next) => void navigate({ search: next })} />
        : <EmptyNotice>Search for a ticker to view its chart.</EmptyNotice>}
    </>
  )
}
