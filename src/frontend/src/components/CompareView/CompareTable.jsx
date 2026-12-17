import { useState } from 'react'
import { usePersistedState } from '../../hooks/usePersistedState.js'
import { usePopover } from '../../hooks/usePopover.js'
import { MetricFormat, formatMetric } from '../../utils/format.js'
import { toggled } from '../../utils/sets.js'
import styles from './CompareTable.module.css'

const { PLAIN, DOLLAR, PERCENT, PERCENT_DECIMAL } = MetricFormat
const SYMBOL_KEY = 'symbol'

const COLUMNS = [
  { key: SYMBOL_KEY,             label: 'Symbol',          path: null,                                                                         format: PLAIN },
  { key: 'current',            label: 'Price',           path: ['quote', 'current'],                                                         format: DOLLAR },
  { key: 'high',               label: 'Day High',        path: ['quote', 'high'],                                                            format: DOLLAR },
  { key: 'low',                label: 'Day Low',         path: ['quote', 'low'],                                                             format: DOLLAR },
  { key: 'marketCap',          label: 'Market Cap',      path: ['financials', 'metrics', 'valuation', 'marketCap'],                          format: DOLLAR },
  { key: 'peTTM',              label: 'P/E (TTM)',       path: ['financials', 'metrics', 'valuation', 'peTTM', 'value'],                     format: PLAIN },
  { key: 'pb',                 label: 'P/B',             path: ['financials', 'metrics', 'valuation', 'pb', 'value'],                        format: PLAIN },
  { key: 'eps',                label: 'EPS',             path: ['financials', 'metrics', 'valuation', 'eps', 'value'],                       format: DOLLAR },
  { key: 'roeTTM',             label: 'ROE (TTM)',       path: ['financials', 'metrics', 'returns', 'roeTTM', 'value'],                      format: PERCENT_DECIMAL },
  { key: 'roaTTM',             label: 'ROA (TTM)',       path: ['financials', 'metrics', 'returns', 'roaTTM', 'value'],                      format: PERCENT_DECIMAL },
  { key: 'grossMarginTTM',     label: 'Gross Margin',    path: ['financials', 'metrics', 'margins', 'grossMarginTTM'],                       format: PERCENT },
  { key: 'netProfitMarginTTM', label: 'Net Margin',      path: ['financials', 'metrics', 'margins', 'netProfitMarginTTM'],                   format: PERCENT },
  { key: 'totalDebtToEquity',  label: 'D/E',             path: ['financials', 'metrics', 'debt', 'totalDebtToEquity', 'value'],              format: PLAIN },
  { key: 'fcfPerShareTTM',     label: 'FCF/Share (TTM)', path: ['financials', 'metrics', 'cashFlow', 'fcfPerShareTTM', 'value'],             format: DOLLAR },
]

const HIDDEN_COLUMNS_KEY = 'finnhub_hidden_columns'
const TOGGLEABLE_COLUMNS = COLUMNS.filter((c) => c.key !== SYMBOL_KEY)

function dig(obj, path) {
  return path.reduce((acc, key) => (acc != null ? acc[key] : null), obj)
}

export default function CompareTable({ tickers, data, onRemove }) {
  const [sortKey, setSortKey] = useState(null)
  const [sortAsc, setSortAsc] = useState(true)
  const [hiddenKeys, setHiddenKeys] = usePersistedState(HIDDEN_COLUMNS_KEY, [])
  const columnsPanel = usePopover()

  const hidden = new Set(hiddenKeys)
  const visibleCols = COLUMNS.filter((c) => !hidden.has(c.key))

  const handleSort = (key) => {
    if (key === SYMBOL_KEY) return
    if (sortKey === key) setSortAsc((v) => !v)
    else { setSortKey(key); setSortAsc(true) }
  }

  const sortColumn = COLUMNS.find((c) => c.key === sortKey)
  const sorted = sortColumn
    ? [...tickers].sort((a, b) => {
      const va = dig(data[a], sortColumn.path) ?? -Infinity
      const vb = dig(data[b], sortColumn.path) ?? -Infinity
      return sortAsc ? va - vb : vb - va
    })
    : tickers

  return (
    <div>
      <div className={styles.toolbar}>
        <div ref={columnsPanel.ref} className={styles.panelWrapper}>
          <button className={styles.colBtn} onClick={columnsPanel.toggle}>
            Columns {columnsPanel.isOpen ? '▲' : '▼'}
          </button>
          {columnsPanel.isOpen && (
            <div className={styles.panel}>
              {TOGGLEABLE_COLUMNS.map((col) => (
                <label key={col.key} className={styles.panelLabel}>
                  <input
                    type="checkbox"
                    checked={!hidden.has(col.key)}
                    onChange={() => setHiddenKeys([...toggled(hidden, col.key)])}
                  />
                  {col.label}
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className={styles.wrapper}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.th} />
              {visibleCols.map((col) => (
                <th
                  key={col.key}
                  className={`${styles.th} ${sortKey === col.key ? styles.thActive : ''}`}
                  onClick={() => handleSort(col.key)}
                >
                  {col.label}{sortKey === col.key ? (sortAsc ? ' ▲' : ' ▼') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((symbol) => (
              <tr key={symbol}>
                <td className={styles.td}>
                  <button className={styles.removeBtn} onClick={() => onRemove(symbol)}>×</button>
                </td>
                <TickerCells symbol={symbol} entry={data[symbol]} visibleCols={visibleCols} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// entry is undefined while loading, { error } on failure, else the ticker's data.
function TickerCells({ symbol, entry, visibleCols }) {
  if (!entry || entry.error) {
    return (
      <>
        <td className={`${styles.td} ${styles.tdSymbol}`}>{symbol}</td>
        <td colSpan={visibleCols.length - 1} className={`${styles.td} ${entry ? styles.error : styles.loading}`}>
          {entry ? entry.error : 'Loading...'}
        </td>
      </>
    )
  }
  return visibleCols.map((col) => (
    col.key === SYMBOL_KEY
      ? <td key={col.key} className={`${styles.td} ${styles.tdSymbol}`}>{symbol}</td>
      : <td key={col.key} className={styles.td}>{formatMetric(dig(entry, col.path), col.format)}</td>
  ))
}
