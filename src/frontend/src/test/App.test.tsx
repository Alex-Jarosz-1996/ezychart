import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { App } from '../App'
import * as api from '../api'

const QUOTE = { symbol: 'AAPL', current: 189.5, high: 191, low: 187.3, open: 188, prev_close: 185 }
const FINANCIALS = {
  symbol: 'AAPL',
  metrics: { valuation: { marketCap: 3e12 } },
  reported: { balanceSheet: [], incomeStatement: [], cashFlowStatement: [] },
}
const OPTIONS = { symbol: 'AAPL', calls: [], puts: [] }

beforeEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  vi.spyOn(api, 'fetchAll').mockResolvedValue([QUOTE, FINANCIALS])
})

const saveCompareList = (tickers: string[]) =>
  localStorage.setItem('finnhub_compare_tickers', JSON.stringify(tickers))

test('shows the login page when there is no session', async () => {
  vi.spyOn(api, 'getSession').mockRejectedValue(new api.ApiError('Not authenticated', 401))

  render(<App />)

  expect(await screen.findByPlaceholderText('Password')).toBeInTheDocument()
})

test('loads the saved compare list once the session is confirmed', async () => {
  saveCompareList(['AAPL'])
  vi.spyOn(api, 'getSession').mockResolvedValue({ csrf_token: 'c1' })

  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))

  expect(await screen.findByText('$189.50')).toBeInTheDocument()
  expect(api.fetchAll).toHaveBeenCalledTimes(1)
  expect(api.fetchAll).toHaveBeenCalledWith('AAPL')
})

test('loads the saved compare list after logging in', async () => {
  saveCompareList(['AAPL'])
  vi.spyOn(api, 'getSession').mockRejectedValue(new api.ApiError('Not authenticated', 401))
  vi.spyOn(api, 'login').mockResolvedValue({ csrf_token: 'c1' })

  render(<App />)
  await userEvent.type(await screen.findByPlaceholderText('Password'), 'secret')
  await userEvent.click(screen.getByRole('button', { name: 'Log in' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))

  expect(await screen.findByText('$189.50')).toBeInTheDocument()
  expect(api.fetchAll).toHaveBeenCalledTimes(1)
})

test('a new options symbol starts without the previous strike filter', async () => {
  vi.spyOn(api, 'getSession').mockResolvedValue({ csrf_token: 'c1' })
  const optionsSpy = vi.spyOn(api, 'fetchOptionsChain').mockResolvedValue(OPTIONS)

  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'Options' }))
  await userEvent.type(screen.getByPlaceholderText(/ticker symbol/i), 'AAPL')
  await userEvent.click(screen.getByRole('button', { name: 'Search' }))
  await userEvent.type(await screen.findByPlaceholderText(/strike price/i), '150')
  await userEvent.click(screen.getByRole('button', { name: 'Filter' }))
  await waitFor(() => expect(optionsSpy).toHaveBeenLastCalledWith('AAPL', 150))

  await userEvent.clear(screen.getByPlaceholderText(/ticker symbol/i))
  await userEvent.type(screen.getByPlaceholderText(/ticker symbol/i), 'MSFT')
  await userEvent.click(screen.getByRole('button', { name: 'Search' }))

  await waitFor(() => expect(optionsSpy).toHaveBeenLastCalledWith('MSFT', null))
  expect(await screen.findByPlaceholderText(/strike price/i)).toHaveValue(null)
})
