import { postJSON } from './client'
import { backtestResponseSchema, type PricePoint, type StrategyKey } from './schemas'

export const runBacktest = (
  prices: PricePoint[],
  strategies: StrategyKey[],
  params: Partial<Record<StrategyKey, Record<string, number>>>,
) => postJSON('/backtest/run', { prices, strategies, params }, backtestResponseSchema)
