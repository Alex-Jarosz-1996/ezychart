import { vi, type Mock } from 'vitest'
import { login, logout } from '../api'
import { logger } from '../utils/logger'

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: () => Promise.resolve(body) }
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
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  await logout()
  fetchMock.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('drops errors logged before there is a session', () => {
  logger.error('boom')

  expect(fetchMock).not.toHaveBeenCalled()
})

test('ships errors during a session with the CSRF token, without reading localStorage', async () => {
  fetchMock.mockResolvedValueOnce(jsonResponse({ csrf_token: 'c1' }))
  await login('secret')
  const getItem = vi.spyOn(Storage.prototype, 'getItem')

  logger.error('boom', { where: 'chart' })

  const [url, init] = fetchMock.mock.calls[1]
  expect(url).toBe('/api/log')
  expect(init.method).toBe('POST')
  expect(init.keepalive).toBe(true)
  expect(init.headers['X-CSRF-Token']).toBe('c1')
  expect(JSON.parse(init.body)).toEqual({ level: 'error', message: 'boom', context: { where: 'chart' } })
  expect(getItem).not.toHaveBeenCalled()
})

test('keeps info to the console', async () => {
  fetchMock.mockResolvedValueOnce(jsonResponse({ csrf_token: 'c1' }))
  await login('secret')

  logger.info('loaded')

  expect(fetchMock).toHaveBeenCalledTimes(1) // the login itself
})
