import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { errorMessage, optionsChainQuery, type OptionsContract } from '../../api'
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

interface Props {
  symbol: string
  strike: number | undefined
  onStrikeChange: (strike: number | undefined) => void
}

// Holds one symbol's chain: give it a new key for a new symbol.
export function OptionsChain({ symbol, strike, onStrikeChange }: Props) {
  const [strikeInput, setStrikeInput] = useState(strike === undefined ? '' : String(strike))
  // The previous chain stays visible while a new strike filter loads.
  const query = useQuery({ ...optionsChainQuery(symbol, strike ?? null), placeholderData: keepPreviousData })

  const loading = query.isFetching
  const error = !loading && query.error ? errorMessage(query.error) : null
  const chain = query.data

  const handleStrikeSubmit = (e: FormEvent) => {
    e.preventDefault()
    const val = parseFloat(strikeInput)
    onStrikeChange(isNaN(val) || val <= 0 ? undefined : val)
  }

  const handleStrikeClear = () => {
    setStrikeInput('')
    onStrikeChange(undefined)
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
            aria-label="Strike price"
            value={strikeInput}
            onChange={(e) => setStrikeInput(e.target.value)}
            className={styles.strikeInput}
          />
        </div>
        <button type="submit" className={styles.filterBtn}>Filter</button>
        {strike !== undefined && (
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
