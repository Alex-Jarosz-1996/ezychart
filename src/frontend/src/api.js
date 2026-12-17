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

export const authHeaders = (token) =>
  token ? { Authorization: `Bearer ${token}` } : {}

const getJSON = (path, token) =>
  fetch(`${API_BASE}${path}`, { headers: authHeaders(token) })
    .then(ensureOk)
    .then((res) => res.json())

const post = (path, body, token) =>
  fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(body),
  }).then(ensureOk)

const postJSON = (path, body, token) => post(path, body, token).then((res) => res.json())

export const login = (password) => postJSON('/auth/login', { password })

export const fetchQuote = (symbol, token) => getJSON(`/quote/${symbol.toUpperCase()}`, token)

export const fetchFinancials = (symbol, token) =>
  getJSON(`/financials/${symbol.toUpperCase()}`, token)

export const fetchAll = (symbol, token) =>
  Promise.all([fetchQuote(symbol, token), fetchFinancials(symbol, token)])

export const getEODChart = (symbol, token, range = '1y') =>
  getJSON(`/chart/eod/${symbol.toUpperCase()}?rng=${range}`, token)

export const getCandlestickChart = (symbol, token, range = '1y') =>
  getJSON(`/chart/eod-candle/${symbol.toUpperCase()}?rng=${range}`, token)

export const getIntradayChart = (symbol, token, interval = 'minute') =>
  getJSON(`/chart/intraday/${symbol.toUpperCase()}?interval=${interval}`, token)

export const runBacktest = (prices, strategies, params, token) =>
  postJSON('/backtest/run', { prices, strategies, params }, token)

export const fetchOptionsChain = (symbol, token, strikePrice = null) => {
  const query = strikePrice ? `?strike_price=${strikePrice}` : ''
  return getJSON(`/options/${symbol.toUpperCase()}${query}`, token)
}

export async function* streamChatMessage(message, history, token) {
  const res = await post('/chat', { message, history }, token)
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
