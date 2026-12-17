import { API_BASE } from './constants'

// --- Response shapes, as the backend and backtest service send them ---

export interface Session {
  csrf_token: string
}

export interface Quote {
  symbol: string
  current: number | null
  high: number | null
  low: number | null
  open: number | null
  prev_close: number | null
}

// A quarterly series metric: its latest value and the period it is for.
// The backend passes Finnhub's metric values through unvalidated: numbers in practice,
// but nothing rules out a string.
type MetricScalar = number | string

export interface MetricSeries {
  value: MetricScalar | null
  asOf: string | null
}

export type MetricValue = MetricScalar | MetricSeries | null

export interface LineItem {
  label?: string
  concept?: string
  value: number | null
}

export type ReportSection = 'balanceSheet' | 'incomeStatement' | 'cashFlowStatement'

export interface Financials {
  symbol: string
  metrics: Record<string, Record<string, MetricValue>>
  reported: Record<ReportSection, LineItem[]>
}

export type ChartRange = '1w' | '1m' | '3m' | '6m' | '1y' | '2y' | 'max'
export type Interval = 'minute' | 'hour'

export interface EodPoint {
  date: string
  price: number
  volume: number
}

export interface Candle {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface EodResponse {
  symbol: string
  range: ChartRange
  data: EodPoint[]
}

export interface CandleResponse {
  symbol: string
  range: ChartRange
  data: Candle[]
}

export interface IntradayResponse {
  symbol: string
  interval: Interval
  data: Candle[]
}

export interface OptionsContract {
  ticker: string
  expiration_date: string
}

export interface OptionsChainResponse {
  symbol: string
  calls: OptionsContract[]
  puts: OptionsContract[]
}

export type StrategyKey = 'sma' | 'rsi' | 'macd' | 'vmacd'

export interface PricePoint {
  date: string
  close: number
  volume: number
}

export interface Trade {
  buy_date: string
  buy_price: number
  sell_date: string
  sell_price: number
  profit_pct: number
}

export interface Signal {
  date: string
  type: 'buy' | 'sell'
  price: number
}

export interface StrategyResult {
  trades: Trade[]
  total_profit_pct: number
  signals: Signal[]
}

export interface BacktestResponse {
  // One entry per requested strategy, plus "combined" when several were run.
  results: Record<string, StrategyResult>
  buy_and_hold_pct: number
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

// --- Errors ---

const DEFAULT_ERROR = 'Request failed'
const UNAUTHORIZED = 401

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export const isUnauthorized = (error: unknown) =>
  error instanceof ApiError && error.status === UNAUTHORIZED

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : DEFAULT_ERROR

function toMessage(status: number, body: unknown): string {
  if (status === 404) return 'Incorrect stock ticker entered'
  const detail = typeof body === 'object' && body !== null && 'detail' in body ? body.detail : null
  if (Array.isArray(detail)) {
    const first: unknown = detail[0]
    return typeof first === 'object' && first !== null && 'msg' in first && typeof first.msg === 'string'
      ? first.msg
      : DEFAULT_ERROR
  }
  if (typeof detail === 'string' && detail) return detail
  return DEFAULT_ERROR
}

async function ensureOk(res: Response): Promise<Response> {
  if (res.ok) return res
  const body: unknown = await res.json().catch(() => null)
  throw new ApiError(toMessage(res.status, body), res.status)
}

// The one place a response body gets its type: the services that send these
// shapes are this project's own, and their contracts are tested there.
const readJSON = <T>(res: Response) => res.json() as Promise<T>

// --- Session ---

// The session itself is an httpOnly cookie the browser sends on its own. Writes
// must also echo the session's CSRF token, which the server hands over on login
// and on /auth/session. It is kept in memory only, never in storage.
const CSRF_HEADER = 'X-CSRF-Token'
let csrfToken: string | null = null

const rememberSession = (session: Session) => {
  csrfToken = session.csrf_token
  return session
}

export const hasSession = () => csrfToken !== null

export const csrfHeaders = (): Record<string, string> => (csrfToken ? { [CSRF_HEADER]: csrfToken } : {})

// --- Requests ---

const getJSON = <T>(path: string) =>
  fetch(`${API_BASE}${path}`)
    .then(ensureOk)
    .then(readJSON<T>)

const post = (path: string, body: unknown) =>
  fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...csrfHeaders() },
    body: JSON.stringify(body),
  }).then(ensureOk)

const postJSON = <T>(path: string, body: unknown) => post(path, body).then(readJSON<T>)

export const login = (password: string) =>
  postJSON<Session>('/auth/login', { password }).then(rememberSession)

export const getSession = () => getJSON<Session>('/auth/session').then(rememberSession)

// Forgets the session here even if the server cannot be told; the cookie then
// simply expires.
export async function logout() {
  csrfToken = null
  await fetch(`${API_BASE}/auth/logout`, { method: 'POST' }).catch(() => undefined)
}

export const fetchQuote = (symbol: string) => getJSON<Quote>(`/quote/${symbol.toUpperCase()}`)

export const fetchFinancials = (symbol: string) =>
  getJSON<Financials>(`/financials/${symbol.toUpperCase()}`)

export const fetchAll = (symbol: string) => Promise.all([fetchQuote(symbol), fetchFinancials(symbol)])

export const getEODChart = (symbol: string, range: ChartRange = '1y') =>
  getJSON<EodResponse>(`/chart/eod/${symbol.toUpperCase()}?rng=${range}`)

export const getCandlestickChart = (symbol: string, range: ChartRange = '1y') =>
  getJSON<CandleResponse>(`/chart/eod-candle/${symbol.toUpperCase()}?rng=${range}`)

export const getIntradayChart = (symbol: string, interval: Interval = 'minute') =>
  getJSON<IntradayResponse>(`/chart/intraday/${symbol.toUpperCase()}?interval=${interval}`)

export const runBacktest = (
  prices: PricePoint[],
  strategies: StrategyKey[],
  params: Partial<Record<StrategyKey, Record<string, number>>>,
) => postJSON<BacktestResponse>('/backtest/run', { prices, strategies, params })

export const fetchOptionsChain = (symbol: string, strikePrice: number | null = null) => {
  const query = strikePrice ? `?strike_price=${strikePrice}` : ''
  return getJSON<OptionsChainResponse>(`/options/${symbol.toUpperCase()}${query}`)
}

// --- Chat stream ---

const SSE_DATA_PREFIX = 'data: '
const SSE_DONE = '[DONE]'

interface StreamEvent {
  token?: string
  error?: string
}

function parseEvent(data: string): StreamEvent | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(data)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  return {
    token: 'token' in parsed && typeof parsed.token === 'string' ? parsed.token : undefined,
    error: 'error' in parsed && typeof parsed.error === 'string' ? parsed.error : undefined,
  }
}

export async function* streamChatMessage(message: string, history: ChatTurn[]) {
  const res = await post('/chat', { message, history })
  if (!res.body) throw new ApiError(DEFAULT_ERROR, res.status)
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
      const event = parseEvent(data)
      if (event?.error) throw new Error(event.error)
      if (event?.token) yield event.token
    }
  }
}
