import type {
  BacktestResponse,
  Candle,
  Financials,
  OptionsChainResponse,
  Quote,
  StrategyResult,
  Trade,
} from '../api'

// Test data with sensible defaults: each test overrides only what it is about.

export const makeQuote = (overrides: Partial<Quote> = {}): Quote => ({
  symbol: 'AAPL',
  current: null,
  high: null,
  low: null,
  open: null,
  prev_close: null,
  ...overrides,
})

export const makeFinancials = (overrides: Partial<Financials> = {}): Financials => ({
  symbol: 'AAPL',
  metrics: {},
  reported: { balanceSheet: [], incomeStatement: [], cashFlowStatement: [] },
  ...overrides,
})

export const makeCandle = (overrides: Partial<Candle> = {}): Candle => ({
  date: '2024-01-01',
  open: 1,
  high: 1,
  low: 1,
  close: 1,
  volume: 0,
  ...overrides,
})

export const makeTrade = (overrides: Partial<Trade> = {}): Trade => ({
  buy_date: '2024-01-02',
  buy_price: 100,
  sell_date: '2024-01-10',
  sell_price: 110,
  profit_pct: 10,
  ...overrides,
})

export const makeStrategyResult = (overrides: Partial<StrategyResult> = {}): StrategyResult => ({
  trades: [],
  total_profit_pct: 0,
  signals: [],
  ...overrides,
})

export const makeBacktestResponse = (overrides: Partial<BacktestResponse> = {}): BacktestResponse => ({
  results: {},
  buy_and_hold_pct: 0,
  ...overrides,
})

export const makeOptionsChain = (overrides: Partial<OptionsChainResponse> = {}): OptionsChainResponse => ({
  symbol: 'AAPL',
  calls: [],
  puts: [],
  ...overrides,
})

// A deferred promise the test settles when it chooses.
export function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}
