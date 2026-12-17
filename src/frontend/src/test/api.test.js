import { vi } from 'vitest'
import {
  fetchOptionsChain,
  fetchQuote,
  login,
  runBacktest,
  streamChatMessage,
} from '../api.js'

const BASE = 'http://localhost:8000/api'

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

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => vi.unstubAllGlobals())

describe('JSON requests', () => {
  it('sends the bearer token and returns the parsed body', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ symbol: 'AAPL' }))

    await expect(fetchQuote('aapl', 'tok')).resolves.toEqual({ symbol: 'AAPL' })
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}/quote/AAPL`, {
      headers: { Authorization: 'Bearer tok' },
    })
  })

  it('posts the login password as JSON without an Authorization header', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ access_token: 't' }))

    await login('secret')

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`${BASE}/auth/login`)
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body)).toEqual({ password: 'secret' })
  })

  it('posts backtest inputs with the token', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ results: {} }))

    await runBacktest([{ close: 1 }], ['sma'], { sma: {} }, 'tok')

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`${BASE}/backtest/run`)
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer tok' })
    expect(JSON.parse(init.body)).toEqual({ prices: [{ close: 1 }], strategies: ['sma'], params: { sma: {} } })
  })

  it('adds the strike price to the options query only when given', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}))

    await fetchOptionsChain('aapl', 'tok', 150)
    await fetchOptionsChain('aapl', 'tok')

    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/options/AAPL?strike_price=150`)
    expect(fetchMock.mock.calls[1][0]).toBe(`${BASE}/options/AAPL`)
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

    const error = await fetchQuote('aapl', 'tok').catch((e) => e)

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

    await expect(collect(streamChatMessage('hi', [], 'tok'))).resolves.toEqual(['Hello', ' world'])
  })

  it('throws the error sent mid-stream', async () => {
    fetchMock.mockResolvedValue(streamResponse(['data: {"error":"AI service error"}\n\n']))

    await expect(collect(streamChatMessage('hi', [], 'tok'))).rejects.toThrow('AI service error')
  })

  it('throws with the status when the request is rejected', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ detail: 'Rate limit exceeded' }, 429))

    const error = await collect(streamChatMessage('hi', [], 'tok')).catch((e) => e)

    expect(error.message).toBe('Rate limit exceeded')
    expect(error.status).toBe(429)
  })

  it('posts the message and history with the token', async () => {
    fetchMock.mockResolvedValue(streamResponse(['data: [DONE]\n\n']))
    const history = [{ role: 'user', content: 'earlier' }]

    await collect(streamChatMessage('hi', history, 'tok'))

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`${BASE}/chat`)
    expect(init.headers.Authorization).toBe('Bearer tok')
    expect(JSON.parse(init.body)).toEqual({ message: 'hi', history })
  })
})
