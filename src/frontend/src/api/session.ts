import { API_BASE, getJSON, postJSON, setCsrfToken } from './client'
import { sessionSchema, type Session } from './schemas'

const rememberSession = (session: Session) => {
  setCsrfToken(session.csrf_token)
  return session
}

export const login = (password: string) =>
  postJSON('/auth/login', { password }, sessionSchema).then(rememberSession)

export const getSession = () => getJSON('/auth/session', sessionSchema).then(rememberSession)

// Forgets the session here even if the server cannot be told; the cookie then
// simply expires.
export async function logout() {
  setCsrfToken(null)
  await fetch(`${API_BASE}/auth/logout`, { method: 'POST' }).catch(() => undefined)
}
