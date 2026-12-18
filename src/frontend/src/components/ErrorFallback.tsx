import styles from './ErrorFallback.module.css'

interface Props {
  title: string
  onRetry: () => void
}

// The error's own message stays in the logs: it is internal detail, not advice.
export function ErrorFallback({ title, onRetry }: Props) {
  return (
    <div className={styles.fallback} role="alert">
      <h2 className={styles.title}>{title}</h2>
      <p className={styles.hint}>Try again, or switch to another tab.</p>
      <button className={styles.retry} type="button" onClick={onRetry}>Try again</button>
    </div>
  )
}
