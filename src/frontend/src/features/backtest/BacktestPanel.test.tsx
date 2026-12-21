import { screen, fireEvent, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { vi } from 'vitest'
import { renderWithClient } from '../../test/renderApp'
import { BacktestPanel } from './BacktestPanel'
import * as backtest from '../../api/backtest'
import * as market from '../../api/market'
import type { BacktestResponse, Candle, CandleResponse } from '../../api'
import { makeCandle } from '../../test/factories'

const MOCK_CANDLES: CandleResponse = {
  symbol: 'AAPL',
  range: '2y',
  data: [
    { date: '2024-01-03', open: 1, high: 1, low: 1, close: 110, volume: 1200 },
    { date: '2024-01-01', open: 1, high: 1, low: 1, close: 100, volume: 1000 },
    { date: '2024-01-02', open: 1, high: 1, low: 1, close: 105, volume: 1100 },
  ],
}

const MOCK_RESULTS: BacktestResponse = {
  results: {
    sma: {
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
    },
  },
  buy_and_hold_pct: 10,
}

function loadSymbol(sym = 'aapl') {
  fireEvent.change(screen.getByPlaceholderText(/ticker symbol/i), {
    target: { value: sym },
  })
  fireEvent.click(screen.getByRole('button', { name: /^load$/i }))
}

beforeEach(() => {
  vi.restoreAllMocks()
})

// Holds the symbol as the backtest page does in the URL.
function Panel() {
  const [symbol, setSymbol] = useState<string>()
  return <BacktestPanel symbol={symbol} onSymbolChange={setSymbol} />
}

describe('BacktestPanel', () => {
  it('shows only the search field before a symbol is loaded', () => {
    renderWithClient(<Panel />)

    expect(screen.getByPlaceholderText(/ticker symbol/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /run backtest/i })).not.toBeInTheDocument()
  })

  it('reveals the controls once a symbol is loaded', () => {
    renderWithClient(<Panel />)
    loadSymbol()

    expect(screen.getByRole('button', { name: /run backtest/i })).toBeInTheDocument()
  })

  it('ignores an empty symbol', () => {
    renderWithClient(<Panel />)
    fireEvent.change(screen.getByPlaceholderText(/ticker symbol/i), {
      target: { value: '   ' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^load$/i }))

    expect(screen.queryByRole('button', { name: /run backtest/i })).not.toBeInTheDocument()
  })

  it('requests two years of candles and runs the backtest for the chosen strategies', async () => {
    const chartSpy = vi.spyOn(market, 'getCandlestickChart').mockResolvedValue(MOCK_CANDLES)
    const runSpy = vi.spyOn(backtest, 'runBacktest').mockResolvedValue(MOCK_RESULTS)

    renderWithClient(<Panel />)
    loadSymbol()
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }))

    await waitFor(() => expect(runSpy).toHaveBeenCalled())

    expect(chartSpy).toHaveBeenCalledWith('AAPL', '2y')

    const [prices, strategies, params] = runSpy.mock.calls[0]
    expect(strategies).toEqual(['sma'])
    expect(params).toHaveProperty('sma')
    // Candles arrive newest-first from the API and must be sorted ascending
    // before the strategies see them.
    expect(prices.map((p) => p.date)).toEqual(['2024-01-01', '2024-01-02', '2024-01-03'])
  })

  it('defaults a missing volume to zero', async () => {
    // A candle without volume: the type rules it out, the panel tolerates it.
    const withoutVolume = { ...makeCandle({ close: 100 }), volume: undefined } as unknown as Candle
    vi.spyOn(market, 'getCandlestickChart').mockResolvedValue({ symbol: 'AAPL', range: '2y', data: [withoutVolume] })
    const runSpy = vi.spyOn(backtest, 'runBacktest').mockResolvedValue(MOCK_RESULTS)

    renderWithClient(<Panel />)
    loadSymbol()
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }))

    await waitFor(() => expect(runSpy).toHaveBeenCalled())
    expect(runSpy.mock.calls[0][0][0].volume).toBe(0)
  })

  it('renders results once the run completes', async () => {
    vi.spyOn(market, 'getCandlestickChart').mockResolvedValue(MOCK_CANDLES)
    vi.spyOn(backtest, 'runBacktest').mockResolvedValue(MOCK_RESULTS)

    renderWithClient(<Panel />)
    loadSymbol()
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }))

    // TradesTable renders the strategy label and the compounded total.
    expect(await screen.findByText('SMA Crossover')).toBeInTheDocument()
    expect(screen.getByText(/Total: \+10\.00%/)).toBeInTheDocument()
  })

  it('shows a busy label while the run is in flight', async () => {
    vi.spyOn(market, 'getCandlestickChart').mockReturnValue(new Promise(() => {}))

    renderWithClient(<Panel />)
    loadSymbol()
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }))

    const button = await screen.findByRole('button', { name: /running/i })
    expect(button).toBeDisabled()
  })

  it('surfaces a failed run as an error message', async () => {
    vi.spyOn(market, 'getCandlestickChart').mockRejectedValue(new Error('FMP unreachable'))

    renderWithClient(<Panel />)
    loadSymbol()
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }))

    expect(await screen.findByText('FMP unreachable')).toBeInTheDocument()
  })

  it('recovers the button state after a failure', async () => {
    vi.spyOn(market, 'getCandlestickChart').mockRejectedValue(new Error('boom'))

    renderWithClient(<Panel />)
    loadSymbol()
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }))

    await screen.findByText('boom')
    expect(screen.getByRole('button', { name: /run backtest/i })).not.toBeDisabled()
  })

  describe('strategy selection', () => {
    it('runs the strategies that are ticked', async () => {
      vi.spyOn(market, 'getCandlestickChart').mockResolvedValue(MOCK_CANDLES)
      const runSpy = vi.spyOn(backtest, 'runBacktest').mockResolvedValue(MOCK_RESULTS)

      renderWithClient(<Panel />)
      loadSymbol()
      fireEvent.click(screen.getByRole('checkbox', { name: /rsi/i }))
      fireEvent.click(screen.getByRole('button', { name: /run backtest/i }))

      await waitFor(() => expect(runSpy).toHaveBeenCalled())

      const [, strategies, params] = runSpy.mock.calls[0]
      expect(strategies).toEqual(['sma', 'rsi'])
      expect(params).toHaveProperty('rsi')
    })

    it('refuses to deselect the last remaining strategy', () => {
      renderWithClient(<Panel />)
      loadSymbol()

      const sma = screen.getByRole('checkbox', { name: /sma/i })
      expect(sma).toBeChecked()

      fireEvent.click(sma)

      // Still checked: running with no strategy at all is not a valid request.
      expect(sma).toBeChecked()
    })
  })
  describe('strategy parameters', () => {
    it('sends edited SMA periods to the backtest', async () => {
      vi.spyOn(market, 'getCandlestickChart').mockResolvedValue(MOCK_CANDLES)
      const runSpy = vi.spyOn(backtest, 'runBacktest').mockResolvedValue(MOCK_RESULTS)

      renderWithClient(<Panel />)
      loadSymbol()
      fireEvent.change(screen.getByLabelText(/short/i), { target: { value: '5' } })
      fireEvent.change(screen.getByLabelText(/long/i), { target: { value: '30' } })
      fireEvent.click(screen.getByRole('button', { name: /run backtest/i }))

      await waitFor(() => expect(runSpy).toHaveBeenCalled())
      expect(runSpy.mock.calls[0][2].sma).toEqual({ short_period: 5, long_period: 30 })
    })

    it('sends edited RSI parameters when RSI is selected', async () => {
      vi.spyOn(market, 'getCandlestickChart').mockResolvedValue(MOCK_CANDLES)
      const runSpy = vi.spyOn(backtest, 'runBacktest').mockResolvedValue(MOCK_RESULTS)

      renderWithClient(<Panel />)
      loadSymbol()
      fireEvent.click(screen.getByRole('checkbox', { name: /rsi/i }))
      fireEvent.change(screen.getByLabelText(/period/i), { target: { value: '7' } })
      fireEvent.click(screen.getByRole('button', { name: /run backtest/i }))

      await waitFor(() => expect(runSpy).toHaveBeenCalled())
      expect(runSpy.mock.calls[0][2].rsi?.period).toBe(7)
    })

    it('only sends parameters for selected strategies', async () => {
      vi.spyOn(market, 'getCandlestickChart').mockResolvedValue(MOCK_CANDLES)
      const runSpy = vi.spyOn(backtest, 'runBacktest').mockResolvedValue(MOCK_RESULTS)

      renderWithClient(<Panel />)
      loadSymbol()
      fireEvent.click(screen.getByRole('button', { name: /run backtest/i }))

      await waitFor(() => expect(runSpy).toHaveBeenCalled())
      const params = runSpy.mock.calls[0][2]
      expect(Object.keys(params)).toEqual(['sma'])
    })

    it('feeds the initial investment through to the results table', async () => {
      vi.spyOn(market, 'getCandlestickChart').mockResolvedValue(MOCK_CANDLES)
      vi.spyOn(backtest, 'runBacktest').mockResolvedValue(MOCK_RESULTS)

      renderWithClient(<Panel />)
      loadSymbol()
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '1000' } })
      fireEvent.click(screen.getByRole('button', { name: /run backtest/i }))

      // 1000 compounded by the single +10% trade.
      expect(await screen.findByText(/\$1,000\.00 → \$1,100\.00/)).toBeInTheDocument()
    })
  })
})
