import { screen, waitFor } from '@testing-library/react'
import { vi } from 'vitest'
import { ApiError } from './api'
import * as market from './api/market'
import * as session from './api/session'
import { COMPARE_TICKERS_KEY } from './constants/storageKeys'
import { renderApp } from './test/renderApp'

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
  vi.spyOn(market, 'fetchQuote').mockResolvedValue(QUOTE)
  vi.spyOn(market, 'fetchFinancials').mockResolvedValue(FINANCIALS)
  vi.spyOn(session, 'logout').mockResolvedValue()
})

const saveCompareList = (tickers: string[]) =>
  localStorage.setItem(COMPARE_TICKERS_KEY, JSON.stringify(tickers))

test('shows the login page when there is no session', async () => {
  vi.spyOn(session, 'getSession').mockRejectedValue(new ApiError('Not authenticated', 401))

  renderApp('/')

  expect(await screen.findByPlaceholderText('Password')).toBeInTheDocument()
})

test('loads the saved compare list once the session is confirmed', async () => {
  saveCompareList(['AAPL'])
  vi.spyOn(session, 'getSession').mockResolvedValue({ csrf_token: 'c1' })

  const { user } = renderApp('/')
  await user.click(await screen.findByRole('link', { name: 'Compare' }))

  expect(await screen.findByText('$189.50')).toBeInTheDocument()
  expect(market.fetchQuote).toHaveBeenCalledTimes(1)
  expect(market.fetchQuote).toHaveBeenCalledWith('AAPL')
})

test('loads the saved compare list after logging in', async () => {
  saveCompareList(['AAPL'])
  vi.spyOn(session, 'getSession').mockRejectedValue(new ApiError('Not authenticated', 401))
  vi.spyOn(session, 'login').mockResolvedValue({ csrf_token: 'c1' })

  const { user } = renderApp('/')
  await user.type(await screen.findByPlaceholderText('Password'), 'secret')
  await user.click(screen.getByRole('button', { name: 'Log in' }))
  await user.click(await screen.findByRole('link', { name: 'Compare' }))

  expect(await screen.findByText('$189.50')).toBeInTheDocument()
  expect(market.fetchQuote).toHaveBeenCalledTimes(1)
})

test('a new options symbol starts without the previous strike filter', async () => {
  vi.spyOn(session, 'getSession').mockResolvedValue({ csrf_token: 'c1' })
  const optionsSpy = vi.spyOn(market, 'fetchOptionsChain').mockResolvedValue(OPTIONS)

  const { user } = renderApp('/')
  await user.click(await screen.findByRole('link', { name: 'Options' }))
  // Pages load lazily: wait for this one before using its search box.
  await screen.findByText('Search for a ticker to view its options chain.')
  await user.type(screen.getByPlaceholderText(/ticker symbol/i), 'AAPL')
  await user.click(screen.getByRole('button', { name: 'Search' }))
  await user.type(await screen.findByPlaceholderText(/strike price/i), '150')
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  await waitFor(() => expect(optionsSpy).toHaveBeenLastCalledWith('AAPL', 150))

  await user.clear(screen.getByPlaceholderText(/ticker symbol/i))
  await user.type(screen.getByPlaceholderText(/ticker symbol/i), 'MSFT')
  await user.click(screen.getByRole('button', { name: 'Search' }))

  await waitFor(() => expect(optionsSpy).toHaveBeenLastCalledWith('MSFT', null))
  expect(await screen.findByPlaceholderText(/strike price/i)).toHaveValue(null)
})
