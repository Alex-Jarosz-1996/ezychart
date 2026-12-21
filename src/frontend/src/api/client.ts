import type { z } from 'zod'

// Same origin in every environment: nginx proxies /api in Docker and Vite does
// in development, so the session cookie needs no CORS credentials.
export const API_BASE = '/api'

const DEFAULT_ERROR = 'Request failed'
const INVALID_RESPONSE = 'Unexpected response from the server'
const UNAUTHORIZED = 401
const NOT_FOUND = 404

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
  if (status === NOT_FOUND) return 'Incorrect stock ticker entered'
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

export async function ensureOk(res: Response): Promise<Response> {
  if (res.ok) return res
  const body: unknown = await res.json().catch(() => null)
  throw new ApiError(toMessage(res.status, body), res.status)
}

async function parse<S extends z.ZodType>(res: Response, schema: S): Promise<z.output<S>> {
  const result = schema.safeParse(await res.json())
  if (!result.success) throw new ApiError(INVALID_RESPONSE, res.status)
  return result.data
}

// The session itself is an httpOnly cookie the browser sends on its own. Writes
// must also echo the session's CSRF token, which the server hands over on login
// and on /auth/session. It is kept in memory only, never in storage.
const CSRF_HEADER = 'X-CSRF-Token'
let csrfToken: string | null = null

export const setCsrfToken = (token: string | null) => {
  csrfToken = token
}

export const hasSession = () => csrfToken !== null

export const csrfHeaders = (): Record<string, string> => (csrfToken ? { [CSRF_HEADER]: csrfToken } : {})

export const getJSON = <S extends z.ZodType>(path: string, schema: S) =>
  fetch(`${API_BASE}${path}`)
    .then(ensureOk)
    .then((res) => parse(res, schema))

export const post = (path: string, body: unknown) =>
  fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...csrfHeaders() },
    body: JSON.stringify(body),
  }).then(ensureOk)

export const postJSON = <S extends z.ZodType>(path: string, body: unknown, schema: S) =>
  post(path, body).then((res) => parse(res, schema))
