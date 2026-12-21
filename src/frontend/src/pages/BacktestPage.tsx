import { getRouteApi } from '@tanstack/react-router'
import { BacktestPanel } from '../features/backtest/BacktestPanel'

const route = getRouteApi('/app/backtest/{-$symbol}')

export function BacktestPage() {
  const { symbol } = route.useParams()
  const navigate = route.useNavigate()

  return (
    <BacktestPanel
      symbol={symbol?.toUpperCase()}
      onSymbolChange={(next) => void navigate({ to: '/backtest/{-$symbol}', params: { symbol: next } })}
    />
  )
}
