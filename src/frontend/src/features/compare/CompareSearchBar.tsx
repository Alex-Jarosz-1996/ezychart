import { useState, type FormEvent } from 'react'
import { MAX_SYMBOL_LENGTH } from '../../constants/symbol'
import styles from './CompareSearchBar.module.css'

interface Props {
  onAdd: (symbol: string) => void
  count: number
  max?: number
}

export function CompareSearchBar({ onAdd, count, max = 10 }: Props) {
  const [value, setValue] = useState('')
  const full = count >= max

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = value.trim().toUpperCase()
    if (trimmed && !full) {
      onAdd(trimmed)
      setValue('')
    }
  }

  return (
    <div className={styles.wrapper}>
      <form onSubmit={handleSubmit} className={styles.form}>
        <input
          className={styles.input}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Add ticker..."
          aria-label="Ticker to add"
          maxLength={MAX_SYMBOL_LENGTH}
          disabled={full}
        />
        <button className={styles.button} type="submit" disabled={full}>
          Add
        </button>
      </form>
      <span className={styles.counter}>{count}/{max} tickers</span>
    </div>
  )
}
