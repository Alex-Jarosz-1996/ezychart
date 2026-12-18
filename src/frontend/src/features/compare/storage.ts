import { COMPARE_TICKERS_KEY } from '../../constants/storageKeys'

// The URL holds the compare list; storage remembers the last one, so the
// Compare tab reopens it.

export const parseTickers = (param: string | undefined) => (param ? param.split(',').filter(Boolean) : [])

export const formatTickers = (tickers: string[]) => (tickers.length ? tickers.join(',') : undefined)

export function readCompareList(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(COMPARE_TICKERS_KEY) ?? '[]')
    return Array.isArray(stored) ? stored.filter((s): s is string => typeof s === 'string') : []
  } catch {
    return []
  }
}

export function saveCompareList(tickers: string[]) {
  localStorage.setItem(COMPARE_TICKERS_KEY, JSON.stringify(tickers))
}
