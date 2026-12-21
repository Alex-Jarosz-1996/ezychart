import { http, HttpResponse } from 'msw'
import { makeFinancials, makeQuote } from './factories'

// Requests the app's views make, answered as a healthy backend would. A test
// overrides one with server.use(...) to set up the case it is about.

export const PRICES: Record<string, number> = { AAPL: 189.5, MSFT: 420, NVDA: 140 }

const priceOf = (symbol: string) => PRICES[symbol] ?? 100

export const sessionHandler = http.get('/api/auth/session', () => HttpResponse.json({ csrf_token: 'c1' }))

export const noSessionHandler = http.get('/api/auth/session', () =>
  HttpResponse.json({ detail: 'Not authenticated' }, { status: 401 }))

export const handlers = [
  sessionHandler,
  http.post('/api/auth/login', () => HttpResponse.json({ csrf_token: 'c1' })),
  http.post('/api/auth/logout', () => new HttpResponse(null, { status: 204 })),
  http.get('/api/quote/:symbol', ({ params }) => {
    const symbol = String(params.symbol)
    return HttpResponse.json(makeQuote({ symbol, current: priceOf(symbol) }))
  }),
  http.get('/api/financials/:symbol', ({ params }) =>
    HttpResponse.json(makeFinancials({ symbol: String(params.symbol) }))),
  http.get('/api/chart/eod/:symbol', ({ params, request }) =>
    HttpResponse.json({
      symbol: String(params.symbol),
      range: new URL(request.url).searchParams.get('rng'),
      data: [{ date: '2024-01-02', price: priceOf(String(params.symbol)), volume: 1000 }],
    })),
  http.get('/api/options/:symbol', ({ params }) =>
    HttpResponse.json({ symbol: String(params.symbol), calls: [], puts: [] })),
]
