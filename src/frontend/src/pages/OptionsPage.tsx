import { getRouteApi } from '@tanstack/react-router'
import { EmptyNotice } from '../components/Notice'
import { SearchBar } from '../components/SearchBar'
import { OptionsChain } from '../features/options/OptionsChain'

const route = getRouteApi('/app/options/{-$symbol}')

export function OptionsPage() {
  const { symbol } = route.useParams()
  const { strike } = route.useSearch()
  const navigate = route.useNavigate()

  return (
    <>
      <SearchBar defaultValue={symbol} onSearch={(next) => void navigate({ to: '/options/{-$symbol}', params: { symbol: next }, search: {} })} />
      {symbol
        ? (
          <OptionsChain
            key={symbol}
            symbol={symbol.toUpperCase()}
            strike={strike}
            onStrikeChange={(next) => void navigate({ search: { strike: next } })}
          />
        )
        : <EmptyNotice>Search for a ticker to view its options chain.</EmptyNotice>}
    </>
  )
}
