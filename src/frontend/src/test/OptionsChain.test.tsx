import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { vi } from 'vitest'
import { OptionsChain } from '../components/OptionsChain/OptionsChain'
import * as api from '../api'
import type { OptionsChainResponse } from '../api'
import { deferred } from './factories'

const MOCK_DATA = {
  symbol: 'AAPL',
  calls: [{ ticker: 'O:AAPL260511C00235000', expiration_date: '2026-05-11' }],
  puts: [{ ticker: 'O:AAPL260511P00235000', expiration_date: '2026-05-11' }],
}

const MOCK_EMPTY = { symbol: 'ZZZZZ', calls: [], puts: [] }

beforeEach(() => {
  vi.restoreAllMocks()
})

test('shows loading while fetching', () => {
  vi.spyOn(api, 'fetchOptionsChain').mockReturnValue(new Promise(() => {}))

  render(<OptionsChain symbol="AAPL" onUnauthorized={vi.fn()} />)

  expect(screen.getByText(/loading/i)).toBeInTheDocument()
})

test('renders calls and puts tables after load', async () => {
  vi.spyOn(api, 'fetchOptionsChain').mockResolvedValue(MOCK_DATA)

  render(<OptionsChain symbol="AAPL" onUnauthorized={vi.fn()} />)

  await waitFor(() => expect(screen.queryByText(/loading/i)).not.toBeInTheDocument())

  expect(screen.getByText('Calls')).toBeInTheDocument()
  expect(screen.getByText('Puts')).toBeInTheDocument()
  expect(screen.getByText('AAPL May 11 2026 $235 Call')).toBeInTheDocument()
  expect(screen.getByText('AAPL May 11 2026 $235 Put')).toBeInTheDocument()
  expect(screen.getAllByText('2026-05-11')).toHaveLength(2)
})

test('shows error message on API failure', async () => {
  vi.spyOn(api, 'fetchOptionsChain').mockRejectedValue(new Error('Polygon error'))

  render(<OptionsChain symbol="AAPL" onUnauthorized={vi.fn()} />)

  await waitFor(() => expect(screen.getByText('Polygon error')).toBeInTheDocument())
})

test('calls onUnauthorized on 401 error', async () => {
  const onUnauthorized = vi.fn()
  const unauth = new api.ApiError('Invalid token', 401)
  vi.spyOn(api, 'fetchOptionsChain').mockRejectedValue(unauth)

  render(<OptionsChain symbol="AAPL" onUnauthorized={onUnauthorized} />)

  await waitFor(() => expect(onUnauthorized).toHaveBeenCalledOnce())
})

test('shows empty state when no contracts returned', async () => {
  vi.spyOn(api, 'fetchOptionsChain').mockResolvedValue(MOCK_EMPTY)

  render(<OptionsChain symbol="ZZZZZ" onUnauthorized={vi.fn()} />)

  await waitFor(() => expect(screen.queryByText(/loading/i)).not.toBeInTheDocument())

  expect(screen.getByText('No calls found.')).toBeInTheDocument()
  expect(screen.getByText('No puts found.')).toBeInTheDocument()
})

test('does not fetch when symbol is null', () => {
  const spy = vi.spyOn(api, 'fetchOptionsChain')

  render(<OptionsChain symbol={null} onUnauthorized={vi.fn()} />)

  expect(spy).not.toHaveBeenCalled()
})

test('passes strike price to API when filter is applied', async () => {
  const spy = vi.spyOn(api, 'fetchOptionsChain').mockResolvedValue(MOCK_DATA)

  render(<OptionsChain symbol="AAPL" onUnauthorized={vi.fn()} />)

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
  const spy = vi.spyOn(api, 'fetchOptionsChain').mockResolvedValueOnce(MOCK_DATA)
  render(<OptionsChain symbol="AAPL" onUnauthorized={vi.fn()} />)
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
  const spy = vi.spyOn(api, 'fetchOptionsChain').mockResolvedValueOnce(MOCK_DATA)
  render(<OptionsChain symbol="AAPL" onUnauthorized={vi.fn()} />)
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
