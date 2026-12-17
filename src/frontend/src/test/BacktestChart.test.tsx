import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { vi } from 'vitest'
import type { BacktestResponse, PricePoint, StrategyResult } from '../api'

// Recharts' ResponsiveContainer measures its parent, and happy-dom reports zero
// width, so the chart subtree never renders and every assertion about it would
// vacuously fail. Giving the container a fixed size makes the real chart render.
vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts')
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => (
      <actual.ResponsiveContainer width={800} height={400}>
        {children}
      </actual.ResponsiveContainer>
    ),
  }
})

const { BacktestChart } = await import('../components/Backtest/BacktestChart')

const PRICE_DATA: PricePoint[] = [
  { date: '2024-01-01', close: 100, volume: 1000 },
  { date: '2024-01-02', close: 105, volume: 1100 },
  { date: '2024-01-03', close: 110, volume: 1200 },
  { date: '2024-01-04', close: 108, volume: 1300 },
]

const SMA_RESULT: StrategyResult = {
  trades: [
    {
      buy_date: '2024-01-01',
      buy_price: 100,
      sell_date: '2024-01-03',
      sell_price: 110,
      profit_pct: 10,
    },
  ],
  total_profit_pct: 10,
  signals: [
    { date: '2024-01-01', type: 'buy', price: 100 },
    { date: '2024-01-03', type: 'sell', price: 110 },
  ],
}

const RSI_RESULT: StrategyResult = {
  trades: [],
  total_profit_pct: 0,
  signals: [{ date: '2024-01-02', type: 'buy', price: 105 }],
}

describe('BacktestChart', () => {
  it('renders nothing without price data', () => {
    const { container } = render(<BacktestChart priceData={[]} results={{ sma: SMA_RESULT }} />)
    expect(container.firstChild).toBeNull()
  })

  it('renders nothing when priceData is missing entirely', () => {
    const { container } = render(<BacktestChart results={{ sma: SMA_RESULT }} />)
    expect(container.firstChild).toBeNull()
  })

  it('renders a chart for a single strategy', () => {
    const { container } = render(
      <BacktestChart priceData={PRICE_DATA} results={{ sma: SMA_RESULT }} />,
    )
    expect(container.querySelector('svg')).toBeTruthy()
  })

  // The component iterates results to collect buy/sell markers. This guards the
  // Object.values(...) traversal — every strategy's signals must be read, not
  // just the first.
  it('reads the signals of every strategy', () => {
    const seen: string[] = []
    const results: BacktestResponse['results'] = {
      get sma() {
        seen.push('sma')
        return SMA_RESULT
      },
      get rsi() {
        seen.push('rsi')
        return RSI_RESULT
      },
    }

    render(<BacktestChart priceData={PRICE_DATA} results={results} />)

    expect(seen.sort()).toEqual(['rsi', 'sma'])
  })

  it('handles a strategy with no trades', () => {
    const { container } = render(
      <BacktestChart priceData={PRICE_DATA} results={{ rsi: RSI_RESULT }} />,
    )
    expect(container.querySelector('svg')).toBeTruthy()
  })

  it('tolerates a result with no trades array', () => {
    // buildResult can omit trades entirely; the component uses optional chaining.
    expect(() =>
      render(
        <BacktestChart
          priceData={PRICE_DATA}
          // Malformed on purpose: the type requires trades.
          results={{ sma: { signals: [], total_profit_pct: 0 } as unknown as StrategyResult }}
        />,
      ),
    ).not.toThrow()
  })

  it('renders with an empty results object', () => {
    expect(() =>
      render(<BacktestChart priceData={PRICE_DATA} results={{}} />),
    ).not.toThrow()
  })
})
