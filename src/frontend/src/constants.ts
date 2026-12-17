// Same origin in every environment: nginx proxies /api in Docker and Vite does
// in development, so the session cookie needs no CORS credentials.
export const API_BASE = '/api'
export const STORAGE_KEY = 'finnhub_compare_tickers'
export const THEME_KEY = 'finnhub_theme'
// Mirrors the backend's symbol pattern ^[A-Za-z.]{1,10}$.
export const MAX_SYMBOL_LENGTH = 10
