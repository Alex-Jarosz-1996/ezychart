import { useEffect, useState } from 'react'

function readJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback }
  catch { return fallback }
}

// useState whose value is mirrored to localStorage as JSON under key.
export function usePersistedState(key, fallback) {
  const [value, setValue] = useState(() => readJSON(key, fallback))
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(value))
  }, [key, value])
  return [value, setValue]
}
