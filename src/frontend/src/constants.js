export const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:8000/api'
export const TOKEN_KEY = 'finnhub_token'
export const STORAGE_KEY = 'finnhub_compare_tickers'
export const THEME_KEY = 'finnhub_theme'
// Mirrors the backend's symbol pattern ^[A-Za-z.]{1,10}$.
export const MAX_SYMBOL_LENGTH = 10
