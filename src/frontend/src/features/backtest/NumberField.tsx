import { useId, type InputHTMLAttributes } from 'react'
import styles from './BacktestPanel.module.css'

interface Props extends InputHTMLAttributes<HTMLInputElement> {
  label: string
  error: string | undefined
}

// A labelled number input whose error is announced as its description.
export function NumberField({ label, error, ...input }: Props) {
  const errorId = useId()
  return (
    <div className={styles.field}>
      <label className={styles.paramLabel}>
        {label}
        <input
          className={styles.numInput}
          type="number"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          {...input}
        />
      </label>
      {error && <span id={errorId} className={styles.fieldError}>{error}</span>}
    </div>
  )
}
