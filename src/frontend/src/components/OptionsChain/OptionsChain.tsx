import { useEffect, useState, type FormEvent } from 'react'
import { errorMessage, fetchOptionsChain, isUnauthorized, type OptionsChainResponse, type OptionsContract } from '../../api'
import styles from './OptionsChain.module.css'

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

// Parses OCC ticker format: O:AAPL260513C00200000
// → "AAPL May 13 2026 200 Call"
function formatTicker(ticker: string) {
  const raw = ticker.startsWith('O:') ? ticker.slice(2) : ticker
  const m = /^([A-Z.]+)(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(raw)
  if (!m) return ticker
  const [, underlying, yy, mm, dd, type, strikeRaw] = m
  const month = MONTHS[parseInt(mm, 10) - 1]
  const day = parseInt(dd, 10)
  const year = `20${yy}`
  const strike = parseInt(strikeRaw, 10) / 1000
  const strikeStr = strike % 1 === 0 ? `$${String(strike)}` : `$${strike.toFixed(2)}`
  const contractType = type === 'C' ? 'Call' : 'Put'
  return `${underlying} ${month} ${day} ${year} ${strikeStr} ${contractType}`
}

// Which strike filter the last answer was for. Loading is "the last answer is
// not for the current filter", and a late answer to an older filter is dropped.
interface Settled {
  strikePrice: number | null
  error: string | null
}

interface Props {
  symbol: string | null
  onUnauthorized: () => void
}

// Holds one symbol's chain: give it a new key for a new symbol.
export function OptionsChain({ symbol, onUnauthorized }: Props) {
  const [chain, setChain] = useState<OptionsChainResponse | null>(null)
  const [settled, setSettled] = useState<Settled | null>(null)
  const [strikeInput, setStrikeInput] = useState('')
  const [strikePrice, setStrikePrice] = useState<number | null>(null)

  // The previous chain stays visible while a new strike filter loads.
  useEffect(() => {
    if (!symbol) return
    let isCurrent = true
    fetchOptionsChain(symbol, strikePrice).then(
      (data) => {
        if (!isCurrent) return
        setChain(data)
        setSettled({ strikePrice, error: null })
      },
      (error: unknown) => {
        if (!isCurrent) return
        setSettled({ strikePrice, error: isUnauthorized(error) ? null : errorMessage(error) })
        if (isUnauthorized(error)) onUnauthorized()
      },
    )
    return () => { isCurrent = false }
  }, [symbol, strikePrice, onUnauthorized])

  const loading = Boolean(symbol) && (settled === null || settled.strikePrice !== strikePrice)
  const error = loading ? null : settled?.error ?? null

  const handleStrikeSubmit = (e: FormEvent) => {
    e.preventDefault()
    const val = parseFloat(strikeInput)
    setStrikePrice(isNaN(val) || val <= 0 ? null : val)
  }

  const handleStrikeClear = () => {
    setStrikeInput('')
    setStrikePrice(null)
  }

  if (!chain && loading) return <div className={styles.loading}>Loading...</div>
  if (!chain && error) return <div className={styles.error}>{error}</div>
  if (!chain) return null

  return (
    <div>
      <form className={styles.filterRow} onSubmit={handleStrikeSubmit}>
        <div className={styles.strikeInputWrapper}>
          <span className={styles.strikePrefix}>$</span>
          <input
            type="number"
            min="0"
            step="any"
            placeholder="Strike price (optional)"
            value={strikeInput}
            onChange={(e) => setStrikeInput(e.target.value)}
            className={styles.strikeInput}
          />
        </div>
        <button type="submit" className={styles.filterBtn}>Filter</button>
        {strikePrice !== null && (
          <button type="button" className={styles.clearBtn} onClick={handleStrikeClear}>Clear</button>
        )}
      </form>
      {loading && <div className={styles.loading}>Loading...</div>}
      {error && <div className={styles.error}>{error}</div>}
      <div className={styles.grid}>
        <ContractTable title="Calls" contracts={chain.calls} variant="call" />
        <ContractTable title="Puts" contracts={chain.puts} variant="put" />
      </div>
    </div>
  )
}

interface ContractTableProps {
  title: string
  contracts: OptionsContract[]
  variant: 'call' | 'put'
}

function ContractTable({ title, contracts, variant }: ContractTableProps) {
  const rowClass = variant === 'call' ? styles.callRow : styles.putRow
  return (
    <div className={styles.section}>
      <div className={styles.sectionTitle}>
        {title}
        <span className={styles.count}>{contracts.length}</span>
      </div>
      {contracts.length === 0 ? (
        <div className={styles.empty}>No {title.toLowerCase()} found.</div>
      ) : (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Contract</th>
              <th>Expiry</th>
            </tr>
          </thead>
          <tbody>
            {contracts.map((c) => (
              <tr key={c.ticker} className={rowClass}>
                <td>{formatTicker(c.ticker)}</td>
                <td>{c.expiration_date}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
