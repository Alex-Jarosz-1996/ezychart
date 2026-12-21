import { screen, fireEvent, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { vi } from 'vitest'
import { renderWithClient } from '../../test/renderApp'
import { OptionsChain } from './OptionsChain'
import * as market from '../../api/market'
import type { OptionsChainResponse } from '../../api'
import { deferred } from '../../test/factories'

const MOCK_DATA = {
  symbol: 'AAPL',
  calls: [{ ticker: 'O:AAPL260511C00235000', expiration_date: '2026-05-11' }],
  puts: [{ ticker: 'O:AAPL260511P00235000', expiration_date: '2026-05-11' }],
}

const MOCK_EMPTY = { symbol: 'ZZZZZ', calls: [], puts: [] }

beforeEach(() => {
  vi.restoreAllMocks()
})

// Holds the strike filter as the options page does in the URL.
function Chain({ symbol }: { symbol: string }) {
  const [strike, setStrike] = useState<number>()
  return <OptionsChain symbol={symbol} strike={strike} onStrikeChange={setStrike} />
}

test('shows loading while fetching', () => {
  vi.spyOn(market, 'fetchOptionsChain').mockReturnValue(new Promise(() => {}))

  renderWithClient(<Chain symbol="AAPL" />)

  expect(screen.getByText(/loading/i)).toBeInTheDocument()
})

test('renders calls and puts tables after load', async () => {
  vi.spyOn(market, 'fetchOptionsChain').mockResolvedValue(MOCK_DATA)

  renderWithClient(<Chain symbol="AAPL" />)

  await waitFor(() => expect(screen.queryByText(/loading/i)).not.toBeInTheDocument())

  expect(screen.getByText('Calls')).toBeInTheDocument()
  expect(screen.getByText('Puts')).toBeInTheDocument()
  expect(screen.getByText('AAPL May 11 2026 $235 Call')).toBeInTheDocument()
  expect(screen.getByText('AAPL May 11 2026 $235 Put')).toBeInTheDocument()
  expect(screen.getAllByText('2026-05-11')).toHaveLength(2)
})

test('shows error message on API failure', async () => {
  vi.spyOn(market, 'fetchOptionsChain').mockRejectedValue(new Error('Polygon error'))

  renderWithClient(<Chain symbol="AAPL" />)

  await waitFor(() => expect(screen.getByText('Polygon error')).toBeInTheDocument())
})

test('shows empty state when no contracts returned', async () => {
  vi.spyOn(market, 'fetchOptionsChain').mockResolvedValue(MOCK_EMPTY)

  renderWithClient(<Chain symbol="ZZZZZ" />)

  await waitFor(() => expect(screen.queryByText(/loading/i)).not.toBeInTheDocument())

  expect(screen.getByText('No calls found.')).toBeInTheDocument()
  expect(screen.getByText('No puts found.')).toBeInTheDocument()
})

test('passes strike price to API when filter is applied', async () => {
  const spy = vi.spyOn(market, 'fetchOptionsChain').mockResolvedValue(MOCK_DATA)

  renderWithClient(<Chain symbol="AAPL" />)

  await waitFor(() => expect(spy).toHaveBeenCalledWith('AAPL', null))

  // Wait for the input itself, not just the request: it only renders once the
  // response has resolved and been committed, which can land a tick after the
  // call. Under a loaded test run the synchronous getBy* lost that race.
  const strikeInput = await screen.findByPlaceholderText(/strike price/i)
  fireEvent.change(strikeInput, { target: { value: '270' } })
  fireEvent.submit(strikeInput.closest('form')!)

  await waitFor(() => expect(spy).toHaveBeenCalledWith('AAPL', 270))
})

test('keeps the current contracts visible while a strike filter loads', async () => {
  const spy = vi.spyOn(market, 'fetchOptionsChain').mockResolvedValueOnce(MOCK_DATA)
  renderWithClient(<Chain symbol="AAPL" />)
  await screen.findByText('AAPL May 11 2026 $235 Call')
  spy.mockReturnValue(new Promise(() => {}))

  fireEvent.change(screen.getByPlaceholderText(/strike price/i), { target: { value: '270' } })
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }))

  expect(await screen.findByText(/loading/i)).toBeInTheDocument()
  expect(screen.getByText('AAPL May 11 2026 $235 Call')).toBeInTheDocument()
})

test('shows the newest strike filter when an older request finishes last', async () => {
  const contract = (strike: number): OptionsChainResponse => ({
    symbol: 'AAPL',
    calls: [{ ticker: `O:AAPL260511C00${strike}000`, expiration_date: '2026-05-11' }],
    puts: [],
  })
  const slow = deferred<OptionsChainResponse>()
  const spy = vi.spyOn(market, 'fetchOptionsChain').mockResolvedValueOnce(MOCK_DATA)
  renderWithClient(<Chain symbol="AAPL" />)
  await screen.findByText('AAPL May 11 2026 $235 Call')

  spy.mockReturnValueOnce(slow.promise)
  fireEvent.change(screen.getByPlaceholderText(/strike price/i), { target: { value: '150' } })
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
  spy.mockResolvedValueOnce(contract(200))
  fireEvent.change(screen.getByPlaceholderText(/strike price/i), { target: { value: '200' } })
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
  await screen.findByText('AAPL May 11 2026 $200 Call')

  slow.resolve(contract(150))

  await new Promise((r) => setTimeout(r, 0))
  expect(screen.getByText('AAPL May 11 2026 $200 Call')).toBeInTheDocument()
  expect(screen.queryByText('AAPL May 11 2026 $150 Call')).not.toBeInTheDocument()
})
