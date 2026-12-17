import { vi } from 'vitest'
import {
  fetchOptionsChain,
  fetchQuote,
  getSession,
  hasSession,
  login,
  logout,
  runBacktest,
  streamChatMessage,
} from '../api.js'

const BASE = '/api'
const CSRF_HEADER = 'X-CSRF-Token'

function jsonResponse(body, status = 200) {
  return { ok: status < 400, status, json: () => Promise.resolve(body) }
}

function unparseableResponse(status) {
  return { ok: false, status, json: () => Promise.reject(new SyntaxError('bad json')) }
}

function streamResponse(chunks) {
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

async function collect(stream) {
  const tokens = []
  for await (const token of stream) tokens.push(token)
  return tokens
}

let fetchMock

beforeEach(async () => {
  fetchMock = vi.fn().mockResolvedValue(jsonResponse(null, 204))
  vi.stubGlobal('fetch', fetchMock)
  await logout() // each test starts without a session
  fetchMock.mockClear()
})

afterEach(() => vi.unstubAllGlobals())

describe('JSON requests', () => {
  it('reads with the session cookie alone: no Authorization header', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ symbol: 'AAPL' }))

    await expect(fetchQuote('aapl')).resolves.toEqual({ symbol: 'AAPL' })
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
    fetchMock.mockResolvedValue(jsonResponse({ results: {} }))

    await runBacktest([{ close: 1 }], ['sma'], { sma: {} })

    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe(`${BASE}/backtest/run`)
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', [CSRF_HEADER]: 'c1' })
    expect(JSON.parse(init.body)).toEqual({ prices: [{ close: 1 }], strategies: ['sma'], params: { sma: {} } })
  })

  it('adds the strike price to the options query only when given', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}))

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
    fetchMock.mockResolvedValue(jsonResponse({ results: {} }))

    await runBacktest([], ['sma'], {})

    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/auth/session`)
    expect(hasSession()).toBe(true)
    expect(fetchMock.mock.calls[1][1].headers[CSRF_HEADER]).toBe('c2')
  })

  it('rejects with the status when there is no session', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ detail: 'Not authenticated' }, 401))

    const error = await getSession().catch((e) => e)

    expect(error.status).toBe(401)
    expect(hasSession()).toBe(false)
  })

  it('logout tells the server to clear the cookie and forgets the CSRF token', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ csrf_token: 'c1' }))
    await login('secret')
    fetchMock.mockClear()

    await logout()
    fetchMock.mockResolvedValue(jsonResponse({ results: {} }))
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

    const error = await fetchQuote('aapl').catch((e) => e)

    expect(error.message).toBe(message)
    expect(error.status).toBe(status)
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

    await expect(collect(streamChatMessage('hi', []))).resolves.toEqual(['Hello', ' world'])
  })

  it('throws the error sent mid-stream', async () => {
    fetchMock.mockResolvedValue(streamResponse(['data: {"error":"AI service error"}\n\n']))

    await expect(collect(streamChatMessage('hi', []))).rejects.toThrow('AI service error')
  })

  it('throws with the status when the request is rejected', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ detail: 'Rate limit exceeded' }, 429))

    const error = await collect(streamChatMessage('hi', [])).catch((e) => e)

    expect(error.message).toBe('Rate limit exceeded')
    expect(error.status).toBe(429)
  })

  it('posts the message and history with the CSRF token', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ csrf_token: 'c1' }))
    await login('secret')
    fetchMock.mockResolvedValue(streamResponse(['data: [DONE]\n\n']))
    const history = [{ role: 'user', content: 'earlier' }]

    await collect(streamChatMessage('hi', history))

    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe(`${BASE}/chat`)
    expect(init.headers[CSRF_HEADER]).toBe('c1')
    expect(init.headers.Authorization).toBeUndefined()
    expect(JSON.parse(init.body)).toEqual({ message: 'hi', history })
  })
})
