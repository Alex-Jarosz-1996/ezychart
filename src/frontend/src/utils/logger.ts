import { API_BASE } from '../constants'
import { csrfHeaders, hasSession } from '../api'

type Level = 'info' | 'warn' | 'error'
type Context = Record<string, unknown>

function ship(level: Level, message: string, context: Context) {
  if (!hasSession()) return // /api/log requires a session; drop pre-login logs silently

  fetch(`${API_BASE}/log`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...csrfHeaders() },
    body: JSON.stringify({ level, message, context }),
    keepalive: true,
  }).catch(() => undefined) // never surface logging errors to the caller
}

function emit(level: Level, message: string, context: Context = {}) {
  const entry = { ts: new Date().toISOString(), level, msg: message, ...context }
  console[level](JSON.stringify(entry)) // levels are named after console methods
  if (level === 'error') ship(level, message, context)
}

export const logger = {
  info:  (message: string, context?: Context) => emit('info',  message, context),
  warn:  (message: string, context?: Context) => emit('warn',  message, context),
  error: (message: string, context?: Context) => emit('error', message, context),
}
