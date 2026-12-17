import type { Quote } from '../../api'
import styles from './QuoteCard.module.css'

const fmt = (n: number | null) => (n != null ? `$${n.toFixed(2)}` : '—')

const FIELDS = [
  ['current', 'Current Price'],
  ['prev_close', 'Prev Close'],
  ['high', 'Day High'],
  ['low', 'Day Low'],
  ['open', 'Open'],
] as const satisfies readonly (readonly [keyof Quote, string])[]

function Change({ current, prevClose }: { current: number | null; prevClose: number | null }) {
  if (current == null || prevClose == null || prevClose === 0) return null
  const diff = current - prevClose
  const pct = (diff / prevClose) * 100
  const positive = diff >= 0
  return (
    <span className={positive ? styles.positive : styles.negative}>
      {positive ? '+' : ''}${diff.toFixed(2)} ({positive ? '+' : ''}{pct.toFixed(2)}%)
    </span>
  )
}

export function QuoteCard({ quote }: { quote: Quote }) {
  return (
    <div>
      <div className={styles.symbolRow}>
        <span className={styles.symbol}>{quote.symbol}</span>
        <Change current={quote.current} prevClose={quote.prev_close} />
      </div>
      <div className={styles.card}>
        {FIELDS.map(([field, label]) => (
          <div key={field} className={styles.item}>
            <span className={styles.label}>{label}</span>
            <span className={styles.value}>{fmt(quote[field])}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
