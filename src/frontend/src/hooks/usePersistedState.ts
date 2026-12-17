import { useEffect, useState } from 'react'

// Stored values are trusted to have the shape this app wrote; anything that
// is not valid JSON falls back.
function readJSON<T>(key: string, fallback: T): T {
  try {
    const stored = localStorage.getItem(key)
    return stored === null ? fallback : (JSON.parse(stored) as T)
  } catch {
    return fallback
  }
}

// useState whose value is mirrored to localStorage as JSON under key.
export function usePersistedState<T>(key: string, fallback: T) {
  const [value, setValue] = useState(() => readJSON(key, fallback))
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(value))
  }, [key, value])
  return [value, setValue] as const
}
