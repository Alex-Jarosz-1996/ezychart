import { http, HttpResponse } from 'msw'
import { screen, waitFor } from '@testing-library/react'
import { COMPARE_TICKERS_KEY } from './constants/storageKeys'
import * as quoteCard from './features/quote/QuoteCard'
import { handlers, noSessionHandler } from './test/handlers'
import { renderApp } from './test/renderApp'
import { server } from './test/server'

// Records the URLs of the requests a handler answers.
function recordRequests(path: string) {
  const urls: URL[] = []
  server.use(http.get(path, ({ request }) => {
    urls.push(new URL(request.url))
    return undefined // fall through to the default handler
  }))
  return urls
}

beforeEach(() => {
  localStorage.clear()
  server.use(...handlers)
})

describe('session', () => {
  it('sends a logged-out deep link to the login page, then back to the link', async () => {
    server.use(noSessionHandler)
    const { router, user } = renderApp('/chart/AAPL?range=6m')

    await user.type(await screen.findByPlaceholderText('Password'), 'secret')
    server.use(...handlers)
    await user.click(screen.getByRole('button', { name: 'Log in' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/chart/AAPL'))
    expect(router.state.location.search).toMatchObject({ range: '6m' })
  })

  it('returns to the login page, marked expired, when a request is refused', async () => {
    server.use(http.get('/api/quote/:symbol', () => HttpResponse.json({ detail: 'Expired' }, { status: 401 })))
    renderApp('/ticker/AAPL')

    expect(await screen.findByText(/your session has expired/i)).toBeInTheDocument()
  })

  it('logging out returns to the login page', async () => {
    const { user } = renderApp('/ticker')

    await user.click(await screen.findByRole('button', { name: 'Log out' }))

    expect(await screen.findByPlaceholderText('Password')).toBeInTheDocument()
  })
})

describe('URL state', () => {
  it('opens the ticker tab from the root', async () => {
    const { router } = renderApp('/')

    await waitFor(() => expect(router.state.location.pathname).toBe('/ticker'))
    expect(await screen.findByText('Search for a ticker to get started.')).toBeInTheDocument()
  })

  it('puts a searched ticker in the URL and shows its quote', async () => {
    const { router, user } = renderApp('/ticker')

    await user.type(await screen.findByPlaceholderText(/ticker symbol/i), 'msft')
    await user.click(screen.getByRole('button', { name: 'Search' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/ticker/MSFT'))
    expect(await screen.findByText('$420.00')).toBeInTheDocument()
  })

  it('shows an unknown ticker as an error', async () => {
    server.use(http.get('/api/quote/:symbol', () => HttpResponse.json({ detail: 'Not found' }, { status: 404 })))
    renderApp('/ticker/ZZZZ')

    expect(await screen.findByText('Incorrect stock ticker entered')).toBeInTheDocument()
  })

  it('loads a deep-linked chart with its range', async () => {
    const requests = recordRequests('/api/chart/eod/:symbol')
    renderApp('/chart/AAPL?range=6m')

    expect(await screen.findByRole('button', { name: '6m' })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(requests.at(-1)?.searchParams.get('rng')).toBe('6m'))
    expect(requests.at(-1)?.pathname).toBe('/api/chart/eod/AAPL')
  })

  it('puts a chosen range in the URL', async () => {
    const { router, user } = renderApp('/chart/AAPL')

    await user.click(await screen.findByRole('button', { name: '3m' }))

    await waitFor(() => expect(router.state.location.search).toMatchObject({ range: '3m' }))
  })

  it('falls back to the default range when the URL has an unknown one', async () => {
    const requests = recordRequests('/api/chart/eod/:symbol')
    renderApp('/chart/AAPL?range=zz')

    await waitFor(() => expect(requests.at(-1)?.searchParams.get('rng')).toBe('1y'))
  })

  it('filters options by the strike in the URL', async () => {
    const requests = recordRequests('/api/options/:symbol')
    renderApp('/options/AAPL?strike=150')

    await waitFor(() => expect(requests.at(-1)?.searchParams.get('strike_price')).toBe('150'))
  })

  it('starts a newly searched options symbol without the previous strike', async () => {
    const requests = recordRequests('/api/options/:symbol')
    const { user } = renderApp('/options/AAPL?strike=150')
    const search = await screen.findByPlaceholderText(/ticker symbol/i)

    await user.clear(search)
    await user.type(search, 'MSFT')
    await user.click(screen.getByRole('button', { name: 'Search' }))

    await waitFor(() => expect(requests.at(-1)?.pathname).toBe('/api/options/MSFT'))
    expect(requests.at(-1)?.searchParams.has('strike_price')).toBe(false)
  })

  it('remembers each tab’s own last view', async () => {
    const { router, user } = renderApp('/chart/AAPL?range=6m')
    await screen.findByRole('button', { name: '6m' })

    await user.click(screen.getByRole('link', { name: 'Options' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/options'))
    await user.click(screen.getByRole('link', { name: 'Chart' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/chart/AAPL'))
    expect(router.state.location.search).toMatchObject({ range: '6m' })
  })

  it('opens a deep-linked chart with its indicators, ignoring unknown ones', async () => {
    renderApp('/chart/AAPL?indicators=rsi,bogus,sma20')

    expect(await screen.findByRole('button', { name: 'RSI' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'SMA 20' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'MACD' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('keeps the chosen indicators after leaving the chart tab and coming back', async () => {
    const { router, user } = renderApp('/chart/AAPL')
    await user.click(await screen.findByRole('button', { name: 'MACD' }))
    await user.click(screen.getByRole('button', { name: 'SMA 50' }))

    await user.click(screen.getByRole('link', { name: 'Ticker' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/ticker'))
    await user.click(screen.getByRole('link', { name: 'Chart' }))

    expect(await screen.findByRole('button', { name: 'MACD' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'SMA 50' })).toHaveAttribute('aria-pressed', 'true')
  })

  it.each(['/ticker/AAPL', '/chart/AAPL', '/options/AAPL'])(
    'shows the current symbol in the search box on %s',
    async (url) => {
      renderApp(url)

      expect(await screen.findByRole('textbox', { name: 'Ticker symbol' })).toHaveValue('AAPL')
    },
  )

  it.each([
    ['/chart', 'Search for a ticker to view its chart.'],
    ['/options', 'Search for a ticker to view its options chain.'],
  ])('asks for a ticker on %s and requests nothing until given one', async (url, prompt) => {
    const charts = recordRequests('/api/chart/eod/:symbol')
    const options = recordRequests('/api/options/:symbol')
    renderApp(url)

    expect(await screen.findByText(prompt)).toBeInTheDocument()
    expect([...charts, ...options]).toEqual([])
  })

  it('shows a way back from an unknown page', async () => {
    renderApp('/no/such/page')

    expect(await screen.findByText(/page not found/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /back to ezychart/i })).toBeInTheDocument()
  })
})

describe('compare list', () => {
  it('loads every ticker in the URL', async () => {
    renderApp('/compare?tickers=AAPL,MSFT')

    expect(await screen.findByText('$189.50')).toBeInTheDocument()
    expect(await screen.findByText('$420.00')).toBeInTheDocument()
  })

  it('puts an added ticker in the URL', async () => {
    const { router, user } = renderApp('/compare?tickers=AAPL')

    await user.type(await screen.findByPlaceholderText(/add ticker/i), 'MSFT')
    await user.keyboard('{Enter}')

    await waitFor(() => expect(router.state.location.search).toMatchObject({ tickers: 'AAPL,MSFT' }))
  })

  it('survives a reload', async () => {
    const first = renderApp('/compare?tickers=AAPL,NVDA')
    await screen.findByText('$140.00')
    first.unmount()

    const { router } = renderApp('/compare')

    expect(await screen.findByText('$140.00')).toBeInTheDocument()
    expect(router.state.location.search).toMatchObject({ tickers: 'AAPL,NVDA' })
  })

  it('stays empty after a reload once the last ticker is removed', async () => {
    const first = renderApp('/compare?tickers=AAPL')
    await first.user.click(await screen.findByRole('button', { name: 'Remove AAPL' }))
    await screen.findByText(/add up to/i)
    first.unmount()

    renderApp('/compare')

    expect(await screen.findByText(/add up to/i)).toBeInTheDocument()
    expect(localStorage.getItem(COMPARE_TICKERS_KEY)).toBe('[]')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})

describe('a view that crashes', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {}) // React reports the caught error
  })

  it('is replaced by an error, and the other tabs still work', async () => {
    vi.spyOn(quoteCard, 'QuoteCard').mockImplementation(() => { throw new Error('render failed') })
    const { user } = renderApp('/ticker/AAPL')

    expect(await screen.findByText('This view failed to load.')).toBeInTheDocument()
    expect(screen.queryByText('render failed')).not.toBeInTheDocument()

    await user.click(screen.getByRole('link', { name: 'Compare' }))
    expect(await screen.findByPlaceholderText(/add ticker/i)).toBeInTheDocument()
  })

  it('renders again after a retry', async () => {
    const crash = vi.spyOn(quoteCard, 'QuoteCard').mockImplementation(() => { throw new Error('render failed') })
    const { user } = renderApp('/ticker/AAPL')
    const retry = await screen.findByRole('button', { name: 'Try again' })

    crash.mockRestore()
    await user.click(retry)

    expect(await screen.findByText('189.5', { exact: false })).toBeInTheDocument()
  })
})
