import type { ReactNode } from 'react'
import styles from './Notice.module.css'

export function EmptyNotice({ children }: { children: ReactNode }) {
  return <div className={styles.empty}>{children}</div>
}

export function ErrorNotice({ children }: { children: ReactNode }) {
  return <div className={styles.error} role="alert">{children}</div>
}
