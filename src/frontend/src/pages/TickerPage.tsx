import { getRouteApi } from '@tanstack/react-router'
import { EmptyNotice } from '../components/Notice'
import { SearchBar } from '../components/SearchBar'
import { QuoteView } from '../features/quote/QuoteView'

const route = getRouteApi('/app/ticker/{-$symbol}')

export function TickerPage() {
  const { symbol } = route.useParams()
  const navigate = route.useNavigate()

  return (
    <>
      <SearchBar defaultValue={symbol} onSearch={(next) => void navigate({ to: '/ticker/{-$symbol}', params: { symbol: next } })} />
      {symbol
        ? <QuoteView symbol={symbol.toUpperCase()} />
        : <EmptyNotice>Search for a ticker to get started.</EmptyNotice>}
    </>
  )
}
