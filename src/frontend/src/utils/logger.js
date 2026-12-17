import { API_BASE, TOKEN_KEY } from '../constants.js'
import { authHeaders } from '../api.js'

function ship(level, message, context) {
  let token = null
  try { token = localStorage.getItem(TOKEN_KEY) } catch { /* storage unavailable */ }
  if (!token) return // /api/log requires auth; drop pre-login logs silently

  fetch(`${API_BASE}/log`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ level, message, context }),
    keepalive: true,
  }).catch(() => {}) // never surface logging errors to the caller
}

function emit(level, message, context = {}) {
  const entry = { ts: new Date().toISOString(), level, msg: message, ...context }
  console[level](JSON.stringify(entry)) // levels are named after console methods
  if (level === 'error') ship(level, message, context)
}

export const logger = {
  info:  (message, context) => emit('info',  message, context),
  warn:  (message, context) => emit('warn',  message, context),
  error: (message, context) => emit('error', message, context),
}
