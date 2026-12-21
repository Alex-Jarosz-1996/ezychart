import { screen, fireEvent, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { vi } from 'vitest'
import { renderWithClient } from '../../test/renderApp'
import { StockChart } from './StockChart'
import { DEFAULT_CHART_VIEW } from './view'
import * as market from '../../api/market'
import type { EodResponse, IntradayResponse } from '../../api'
import { deferred } from '../../test/factories'

const MOCK_EOD: EodResponse = {
  symbol: 'AAPL',
  range: '1y',
  data: [
    { date: '2024-01-02', price: 187.0, volume: 50000000 },
    { date: '2024-01-03', price: 189.0, volume: 48000000 },
  ],
}

const MOCK_INTRADAY: IntradayResponse = {
  symbol: 'AAPL',
  interval: 'minute',
  data: [
    { date: '2024-01-03T10:00:00', open: 187.0, high: 188.5, low: 186.5, close: 188.0, volume: 1200000 },
    { date: '2024-01-03T10:05:00', open: 188.0, high: 189.0, low: 187.5, close: 188.5, volume: 900000 },
  ],
}

beforeEach(() => {
  vi.restoreAllMocks()
})

// Holds the view as the chart page does in the URL.
function Chart({ symbol }: { symbol: string }) {
  const [view, setView] = useState(DEFAULT_CHART_VIEW)
  return <StockChart symbol={symbol} view={view} onViewChange={setView} />
}

describe('StockChart', () => {
  it('shows loading state while fetching', () => {
    vi.spyOn(market, 'getEODChart').mockReturnValue(new Promise(() => {}))

    renderWithClient(<Chart symbol="AAPL" />)

    expect(screen.getByText(/loading/i)).toBeInTheDocument()
  })

  it('renders EOD chart data after load', async () => {
    vi.spyOn(market, 'getEODChart').mockResolvedValue(MOCK_EOD)

    renderWithClient(<Chart symbol="AAPL" />)

    await waitFor(() => expect(screen.queryByText(/loading/i)).not.toBeInTheDocument())
    expect(screen.getByText(/price chart/i)).toBeInTheDocument()
  })

  it('shows error message on API failure', async () => {
    vi.spyOn(market, 'getEODChart').mockRejectedValue(new Error('FMP API unreachable'))

    renderWithClient(<Chart symbol="AAPL" />)

    await waitFor(() => expect(screen.getByText(/FMP API unreachable/i)).toBeInTheDocument())
  })

  it('switches to intraday mode when Intraday button is clicked', async () => {
    vi.spyOn(market, 'getEODChart').mockResolvedValue(MOCK_EOD)
    const intradaySpy = vi.spyOn(market, 'getIntradayChart').mockResolvedValue(MOCK_INTRADAY)

    renderWithClient(<Chart symbol="AAPL" />)
    await waitFor(() => expect(screen.queryByText(/loading/i)).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /intraday/i }))

    await waitFor(() => expect(intradaySpy).toHaveBeenCalledWith('AAPL', 'minute'))
  })

  it('calls refresh when refresh button is clicked', async () => {
    const eodSpy = vi.spyOn(market, 'getEODChart').mockResolvedValue(MOCK_EOD)

    renderWithClient(<Chart symbol="AAPL" />)
    // Wait for initial load to finish
    await waitFor(() => expect(screen.queryByText(/loading/i)).not.toBeInTheDocument())
    const callsBefore = eodSpy.mock.calls.length

    fireEvent.click(screen.getByRole('button', { name: /refresh/i }))

    await waitFor(() => expect(eodSpy.mock.calls.length).toBeGreaterThan(callsBefore))
  })

  it('shows "no chart data" when data array is empty', async () => {
    vi.spyOn(market, 'getEODChart').mockResolvedValue({ symbol: 'AAPL', range: '1y', data: [] })

    renderWithClient(<Chart symbol="AAPL" />)

    await waitFor(() => expect(screen.getByText(/no chart data/i)).toBeInTheDocument())
  })

  it('shows "updated" timestamp after successful load', async () => {
    vi.spyOn(market, 'getEODChart').mockResolvedValue(MOCK_EOD)

    renderWithClient(<Chart symbol="AAPL" />)

    await waitFor(() => expect(screen.getByText(/updated/i)).toBeInTheDocument())
  })

  it('calls getEODChart with selected range when a range button is clicked', async () => {
    const eodSpy = vi.spyOn(market, 'getEODChart').mockResolvedValue(MOCK_EOD)

    renderWithClient(<Chart symbol="AAPL" />)
    await waitFor(() => expect(screen.queryByText(/loading/i)).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '1w' }))

    await waitFor(() =>
      expect(eodSpy).toHaveBeenCalledWith('AAPL', '1w')
    )
  })

  it('calls getIntradayChart with selected interval when an interval button is clicked', async () => {
    vi.spyOn(market, 'getEODChart').mockResolvedValue(MOCK_EOD)
    const intradaySpy = vi.spyOn(market, 'getIntradayChart').mockResolvedValue(MOCK_INTRADAY)

    renderWithClient(<Chart symbol="AAPL" />)
    await waitFor(() => expect(screen.queryByText(/loading/i)).not.toBeInTheDocument())

    // Switch to intraday first
    fireEvent.click(screen.getByRole('button', { name: /intraday/i }))
    await waitFor(() => expect(intradaySpy).toHaveBeenCalledWith('AAPL', 'minute'))

    // Now select a different interval
    fireEvent.click(screen.getByRole('button', { name: /hour/i }))

    await waitFor(() =>
      expect(intradaySpy).toHaveBeenCalledWith('AAPL', 'hour')
    )
  })

})

describe('StockChart with responses arriving out of order', () => {
  it('keeps the newest range when an older request finishes last', async () => {
    const oneYear = deferred<EodResponse>()
    const oneWeek = deferred<EodResponse>()
    vi.spyOn(market, 'getEODChart').mockImplementation((_, range) =>
      range === '1w' ? oneWeek.promise : oneYear.promise)

    renderWithClient(<Chart symbol="AAPL" />)
    fireEvent.click(screen.getByRole('button', { name: '1w' }))
    oneWeek.resolve(MOCK_EOD)
    await waitFor(() => expect(screen.queryByText(/loading/i)).not.toBeInTheDocument())
    oneYear.resolve({ symbol: 'AAPL', range: '1y', data: [] })

    // The stale, empty 1y answer must not replace the 1w chart.
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByText(/no chart data/i)).not.toBeInTheDocument()
  })
})
