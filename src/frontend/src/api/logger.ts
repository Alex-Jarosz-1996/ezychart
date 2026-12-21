import { API_BASE, csrfHeaders, hasSession } from './client'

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

// Enough of a trace to place the failure without shipping whole stacks.
const LOGGED_TRACE_LENGTH = 500

/** Logs an error that a boundary caught while rendering. */
export function logRenderError(thrown: unknown, componentStack: string | null | undefined) {
  const error = thrown instanceof Error ? thrown : new Error(String(thrown))
  logger.error(error.message, {
    stack: error.stack?.slice(0, LOGGED_TRACE_LENGTH),
    componentStack: componentStack?.slice(0, LOGGED_TRACE_LENGTH),
  })
}
