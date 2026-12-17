import { API_BASE } from './constants.js'

const DEFAULT_ERROR = 'Request failed'
const SSE_DATA_PREFIX = 'data: '
const SSE_DONE = '[DONE]'

function toMessage(status, body) {
  if (status === 404) return 'Incorrect stock ticker entered'
  const detail = body?.detail
  if (Array.isArray(detail)) return detail[0]?.msg ?? DEFAULT_ERROR
  if (typeof detail === 'string' && detail) return detail
  return DEFAULT_ERROR
}

async function ensureOk(res) {
  if (res.ok) return res
  const body = await res.json().catch(() => null)
  const error = new Error(toMessage(res.status, body))
  error.status = res.status
  throw error
}

// The session itself is an httpOnly cookie the browser sends on its own. Writes
// must also echo the session's CSRF token, which the server hands over on login
// and on /auth/session. It is kept in memory only, never in storage.
const CSRF_HEADER = 'X-CSRF-Token'
let csrfToken = null

const rememberSession = (session) => {
  csrfToken = session.csrf_token
  return session
}

export const hasSession = () => csrfToken !== null

export const csrfHeaders = () => (csrfToken ? { [CSRF_HEADER]: csrfToken } : {})

const getJSON = (path) =>
  fetch(`${API_BASE}${path}`)
    .then(ensureOk)
    .then((res) => res.json())

const post = (path, body) =>
  fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...csrfHeaders() },
    body: JSON.stringify(body),
  }).then(ensureOk)

const postJSON = (path, body) => post(path, body).then((res) => res.json())

export const login = (password) => postJSON('/auth/login', { password }).then(rememberSession)

export const getSession = () => getJSON('/auth/session').then(rememberSession)

// Forgets the session here even if the server cannot be told; the cookie then
// simply expires.
export async function logout() {
  csrfToken = null
  await fetch(`${API_BASE}/auth/logout`, { method: 'POST' }).catch(() => {})
}

export const fetchQuote = (symbol) => getJSON(`/quote/${symbol.toUpperCase()}`)

export const fetchFinancials = (symbol) => getJSON(`/financials/${symbol.toUpperCase()}`)

export const fetchAll = (symbol) => Promise.all([fetchQuote(symbol), fetchFinancials(symbol)])

export const getEODChart = (symbol, range = '1y') =>
  getJSON(`/chart/eod/${symbol.toUpperCase()}?rng=${range}`)

export const getCandlestickChart = (symbol, range = '1y') =>
  getJSON(`/chart/eod-candle/${symbol.toUpperCase()}?rng=${range}`)

export const getIntradayChart = (symbol, interval = 'minute') =>
  getJSON(`/chart/intraday/${symbol.toUpperCase()}?interval=${interval}`)

export const runBacktest = (prices, strategies, params) =>
  postJSON('/backtest/run', { prices, strategies, params })

export const fetchOptionsChain = (symbol, strikePrice = null) => {
  const query = strikePrice ? `?strike_price=${strikePrice}` : ''
  return getJSON(`/options/${symbol.toUpperCase()}${query}`)
}

export async function* streamChatMessage(message, history) {
  const res = await post('/chat', { message, history })
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.startsWith(SSE_DATA_PREFIX)) continue
      const data = line.slice(SSE_DATA_PREFIX.length).trim()
      if (data === SSE_DONE) return
      let parsed
      try { parsed = JSON.parse(data) } catch { continue }
      if (parsed.error) throw new Error(parsed.error)
      if (parsed.token) yield parsed.token
    }
  }
}
