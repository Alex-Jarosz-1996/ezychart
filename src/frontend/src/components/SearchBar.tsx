import { useState, type FormEvent } from 'react'
import { MAX_SYMBOL_LENGTH } from '../constants/symbol'
import styles from './SearchBar.module.css'

interface Props {
  onSearch: (symbol: string) => void
  placeholder?: string
  defaultValue?: string
}

export function SearchBar({ onSearch, placeholder = 'Enter ticker symbol...', defaultValue = '' }: Props) {
  const [value, setValue] = useState(defaultValue)

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = value.trim()
    if (trimmed) onSearch(trimmed.toUpperCase())
  }

  return (
    <form onSubmit={handleSubmit} className={styles.form}>
      <input
        className={styles.input}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder}
        aria-label="Ticker symbol"
        maxLength={MAX_SYMBOL_LENGTH}
      />
      <button className={styles.button} type="submit">Search</button>
    </form>
  )
}
