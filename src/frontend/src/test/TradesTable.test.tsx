import { render, screen, fireEvent, within } from '@testing-library/react'
import { vi } from 'vitest'
import { TradesTable } from '../components/Backtest/TradesTable'
import { makeStrategyResult } from './factories'

const TRADE = {
  buy_date: '2024-01-02',
  buy_price: 100,
  sell_date: '2024-01-10',
  sell_price: 110,
  profit_pct: 10,
}

const LOSS = {
  buy_date: '2024-02-01',
  buy_price: 200,
  sell_date: '2024-02-05',
  sell_price: 180,
  profit_pct: -10,
}

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('TradesTable', () => {
  it('renders nothing when there are no strategies', () => {
    const { container } = render(<TradesTable results={{}} />)
    expect(container.firstChild).toBeNull()
  })

  it('maps strategy keys to readable labels', () => {
    render(<TradesTable results={{ sma: makeStrategyResult({ trades: [TRADE] }) }} />)
    expect(screen.getByText('SMA Crossover')).toBeInTheDocument()
  })

  it('falls back to an uppercased key for unknown strategies', () => {
    render(<TradesTable results={{ wibble: makeStrategyResult({ trades: [] }) }} />)
    expect(screen.getByText('WIBBLE')).toBeInTheDocument()
  })

  it('renders a row per trade with formatted prices', () => {
    render(<TradesTable results={{ sma: makeStrategyResult({ trades: [TRADE, LOSS] }) }} />)

    const rows = screen.getAllByRole('row').slice(1) // drop the header
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('$100.00')).toBeInTheDocument()
    expect(within(rows[0]).getByText('$110.00')).toBeInTheDocument()
  })

  it('signs profit percentages', () => {
    render(<TradesTable results={{ sma: makeStrategyResult({ trades: [TRADE, LOSS] }) }} />)
    expect(screen.getByText('+10.00%')).toBeInTheDocument()
    expect(screen.getByText('-10.00%')).toBeInTheDocument()
  })

  it('compounds the total rather than summing trade percentages', () => {
    // Two +10% trades compound to +21%, not +20%.
    render(
      <TradesTable results={{ sma: makeStrategyResult({ trades: [TRADE, { ...TRADE, profit_pct: 10 }] }) }} />,
    )
    expect(screen.getByText(/Total: \+21\.00%/)).toBeInTheDocument()
  })

  it('shows the compounded portfolio value against the initial investment', () => {
    render(
      <TradesTable results={{ sma: makeStrategyResult({ trades: [TRADE] }) }} initialInvestment={1000} />,
    )
    // 1000 -> +10% -> 1100
    expect(screen.getByText(/\$1,000\.00 → \$1,100\.00/)).toBeInTheDocument()
  })

  it('reports an empty strategy without a table', () => {
    render(<TradesTable results={{ rsi: makeStrategyResult({ trades: [] }) }} />)

    expect(screen.getByText(/no completed trades/i)).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText('0 trades')).toBeInTheDocument()
  })

  it('uses the singular for exactly one trade', () => {
    render(<TradesTable results={{ sma: makeStrategyResult({ trades: [TRADE] }) }} />)
    expect(screen.getByText('1 trade')).toBeInTheDocument()
  })

  it('shows buy & hold only when supplied', () => {
    const { rerender } = render(<TradesTable results={{ sma: makeStrategyResult({ trades: [TRADE] }) }} />)
    expect(screen.queryByText(/B&H/)).not.toBeInTheDocument()

    rerender(
      <TradesTable results={{ sma: makeStrategyResult({ trades: [TRADE] }) }} buyAndHoldPct={5.5} />,
    )
    expect(screen.getByText(/B&H/)).toBeInTheDocument()
    expect(screen.getByText('+5.50%')).toBeInTheDocument()
  })

  it('renders a section per strategy', () => {
    render(
      <TradesTable results={{ sma: makeStrategyResult({ trades: [TRADE] }), rsi: makeStrategyResult({ trades: [LOSS] }) }} />,
    )
    expect(screen.getByText('SMA Crossover')).toBeInTheDocument()
    expect(screen.getByText('RSI')).toBeInTheDocument()
  })

  describe('CSV export', () => {
    it('is offered only when there are trades', () => {
      const { rerender } = render(<TradesTable results={{ sma: makeStrategyResult({ trades: [] }) }} />)
      expect(screen.queryByRole('button', { name: /export csv/i })).not.toBeInTheDocument()

      rerender(<TradesTable results={{ sma: makeStrategyResult({ trades: [TRADE] }) }} />)
      expect(screen.getByRole('button', { name: /export csv/i })).toBeInTheDocument()
    })

    it('builds a CSV blob and triggers a download', () => {
      const createObjectURL = vi.fn((_blob: Blob) => 'blob:fake')
      const revokeObjectURL = vi.fn()
      vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL })
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

      render(<TradesTable results={{ sma: makeStrategyResult({ trades: [TRADE] }) }} buyAndHoldPct={5} />)
      fireEvent.click(screen.getByRole('button', { name: /export csv/i }))

      expect(createObjectURL).toHaveBeenCalledTimes(1)
      expect(click).toHaveBeenCalledTimes(1)
      expect(revokeObjectURL).toHaveBeenCalledTimes(1)

      const blob = createObjectURL.mock.calls[0][0]
      expect(blob.type).toBe('text/csv')

      vi.unstubAllGlobals()
    })
  })
})
