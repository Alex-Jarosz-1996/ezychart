import { vi, type Mock } from 'vitest'
import {
  fetchOptionsChain,
  fetchQuote,
  getSession,
  hasSession,
  login,
  logout,
  runBacktest,
  streamChatMessage,
  type ChatTurn,
  type PricePoint,
} from '.'

const BASE = '/api'

// Complete bodies: responses are now checked against their schema.
const QUOTE = { symbol: 'AAPL', current: 190, high: 192, low: 188, open: 189, prev_close: 187 }
const BACKTEST_RESULT = { results: {}, buy_and_hold_pct: 0 }
const EMPTY_CHAIN = { symbol: 'AAPL', calls: [], puts: [] }
const CSRF_HEADER = 'X-CSRF-Token'

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: () => Promise.resolve(body) }
}

function unparseableResponse(status: number) {
  return { ok: false, status, json: () => Promise.reject(new SyntaxError('bad json')) }
}

function streamResponse(chunks: string[]) {
  const encoder = new TextEncoder()
  const queue = chunks.map((chunk) => encoder.encode(chunk))
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: () => Promise.resolve(
          queue.length ? { done: false, value: queue.shift() } : { done: true, value: undefined }
        ),
      }),
    },
  }
}

async function collect<T>(stream: AsyncIterable<T>) {
  const items: T[] = []
  for await (const item of stream) items.push(item)
  return items
}

// What the client passes to fetch, as these tests read it back.
interface SentRequest {
  method?: string
  headers: Record<string, string>
  body: string
  keepalive?: boolean
}

let fetchMock: Mock<(url: string, init: SentRequest) => Promise<unknown>>

beforeEach(async () => {
  fetchMock = vi.fn<(url: string, init: SentRequest) => Promise<unknown>>().mockResolvedValue(jsonResponse(null, 204))
  vi.stubGlobal('fetch', fetchMock)
  await logout() // each test starts without a session
  fetchMock.mockClear()
})

afterEach(() => vi.unstubAllGlobals())

describe('JSON requests', () => {
  it('reads with the session cookie alone: no Authorization header', async () => {
    fetchMock.mockResolvedValue(jsonResponse(QUOTE))

    await expect(fetchQuote('aapl')).resolves.toEqual(QUOTE)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`${BASE}/quote/AAPL`)
    expect(init?.headers?.Authorization).toBeUndefined()
  })

  it('posts the login password as JSON, with no CSRF header before a session exists', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ csrf_token: 'c1' }))

    await login('secret')

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`${BASE}/auth/login`)
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body)).toEqual({ password: 'secret' })
  })

  it('posts backtest inputs with the CSRF token from login', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ csrf_token: 'c1' }))
    await login('secret')
    fetchMock.mockResolvedValue(jsonResponse(BACKTEST_RESULT))

    const point: PricePoint = { date: '2024-01-01', close: 1, volume: 0 }
    await runBacktest([point], ['sma'], { sma: {} })

    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe(`${BASE}/backtest/run`)
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', [CSRF_HEADER]: 'c1' })
    expect(JSON.parse(init.body)).toEqual({ prices: [point], strategies: ['sma'], params: { sma: {} } })
  })

  it('adds the strike price to the options query only when given', async () => {
    fetchMock.mockResolvedValue(jsonResponse(EMPTY_CHAIN))

    await fetchOptionsChain('aapl', 150)
    await fetchOptionsChain('aapl')

    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/options/AAPL?strike_price=150`)
    expect(fetchMock.mock.calls[1][0]).toBe(`${BASE}/options/AAPL`)
  })
})

describe('session', () => {
  it('starts without one', () => {
    expect(hasSession()).toBe(false)
  })

  it('recovers the CSRF token from /auth/session after a reload', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ csrf_token: 'c2' }))
    await getSession()
    fetchMock.mockResolvedValue(jsonResponse(BACKTEST_RESULT))

    await runBacktest([], ['sma'], {})

    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/auth/session`)
    expect(hasSession()).toBe(true)
    expect(fetchMock.mock.calls[1][1].headers[CSRF_HEADER]).toBe('c2')
  })

  it('rejects with the status when there is no session', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ detail: 'Not authenticated' }, 401))

    await expect(getSession()).rejects.toMatchObject({ status: 401 })
    expect(hasSession()).toBe(false)
  })

  it('logout tells the server to clear the cookie and forgets the CSRF token', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ csrf_token: 'c1' }))
    await login('secret')
    fetchMock.mockClear()

    await logout()
    fetchMock.mockResolvedValue(jsonResponse(BACKTEST_RESULT))
    await runBacktest([], ['sma'], {})

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`${BASE}/auth/logout`)
    expect(init.method).toBe('POST')
    expect(hasSession()).toBe(false)
    expect(fetchMock.mock.calls[1][1].headers[CSRF_HEADER]).toBeUndefined()
  })

  it('logout still forgets the session when the server cannot be reached', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ csrf_token: 'c1' }))
    await login('secret')
    fetchMock.mockRejectedValue(new TypeError('network down'))

    await expect(logout()).resolves.toBeUndefined()
    expect(hasSession()).toBe(false)
  })
})

describe('error responses', () => {
  it.each([
    ['a 404 as a wrong ticker', jsonResponse({ detail: 'ignored' }, 404), 404, 'Incorrect stock ticker entered'],
    ['a string detail verbatim', jsonResponse({ detail: 'Quota hit' }, 429), 429, 'Quota hit'],
    ['the first validation message', jsonResponse({ detail: [{ msg: 'bad symbol' }] }, 422), 422, 'bad symbol'],
    ['an empty detail generically', jsonResponse({ detail: '' }, 500), 500, 'Request failed'],
    ['an unparseable body generically', unparseableResponse(502), 502, 'Request failed'],
  ])('reports %s', async (_, response, status, message) => {
    fetchMock.mockResolvedValue(response)

    await expect(fetchQuote('aapl')).rejects.toMatchObject({ message, status })
  })
})

describe('streamChatMessage', () => {
  it('yields tokens, including one split across chunks, and stops at [DONE]', async () => {
    fetchMock.mockResolvedValue(streamResponse([
      'data: {"token":"Hel',
      'lo"}\n\ndata: {"token":" world"}\n\n',
      ': keep-alive\ndata: not-json\n\n',
      'data: [DONE]\n\ndata: {"token":"after done"}\n\n',
    ]))

    await expect(collect(streamChatMessage('hi', []))).resolves.toEqual([{ token: 'Hello' }, { token: ' world' }])
  })

  it('yields the model that answered', async () => {
    fetchMock.mockResolvedValue(streamResponse([
      'data: {"model":"some/model:free"}\n\ndata: {"token":"Hi"}\n\ndata: [DONE]\n\n',
    ]))

    await expect(collect(streamChatMessage('hi', []))).resolves.toEqual([{ model: 'some/model:free' }, { token: 'Hi' }])
  })

  it('throws the error sent mid-stream', async () => {
    fetchMock.mockResolvedValue(streamResponse(['data: {"error":"AI service error"}\n\n']))

    await expect(collect(streamChatMessage('hi', []))).rejects.toThrow('AI service error')
  })

  it('throws with the status when the request is rejected', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ detail: 'Rate limit exceeded' }, 429))

    await expect(collect(streamChatMessage('hi', []))).rejects.toMatchObject({
      message: 'Rate limit exceeded',
      status: 429,
    })
  })

  it('posts the message and history with the CSRF token', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ csrf_token: 'c1' }))
    await login('secret')
    fetchMock.mockResolvedValue(streamResponse(['data: [DONE]\n\n']))
    const history: ChatTurn[] = [{ role: 'user', content: 'earlier' }]

    await collect(streamChatMessage('hi', history))

    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe(`${BASE}/chat`)
    expect(init.headers[CSRF_HEADER]).toBe('c1')
    expect(init.headers.Authorization).toBeUndefined()
    expect(JSON.parse(init.body)).toEqual({ message: 'hi', history })
  })
})
