import styles from './StockChart.module.css'

export interface Option<T extends string> {
  value: T
  label: string
}

interface Props<T extends string> {
  options: Option<T>[]
  isActive: (value: T) => boolean
  onSelect: (value: T) => void
}

export function ToggleGroup<T extends string>({ options, isActive, onSelect }: Props<T>) {
  return (
    <div className={styles.toggleGroup}>
      {options.map(({ value, label }) => (
        <button
          key={value}
          className={`${styles.toggleBtn} ${isActive(value) ? styles.toggleBtnActive : ''}`}
          aria-pressed={isActive(value)}
          onClick={() => onSelect(value)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
