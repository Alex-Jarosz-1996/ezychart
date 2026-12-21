import { usePersistedState } from '../../hooks/usePersistedState'
import { usePopover } from '../../hooks/usePopover'
import { toggled } from '../../utils/sets'
import styles from './FilterableTable.module.css'

export interface Row {
  key: string
  label: string
  // Already formatted for display.
  value: string
}

interface Props {
  title: string
  rows: Row[]
}

// A collapsible label/value table whose rows can each be hidden. Both choices
// persist per title.
export function FilterableTable({ title, rows }: Props) {
  const [collapsed, setCollapsed] = usePersistedState(`finnhub_group_collapsed_${title}`, false)
  const [hiddenKeys, setHiddenKeys] = usePersistedState<string[]>(`finnhub_hidden_metrics_${title}`, [])
  const { ref: filterRef, isOpen: filterOpen, toggle: toggleFilter } = usePopover()

  if (rows.length === 0) return null

  const hidden = new Set(hiddenKeys)
  const rowKeys = rows.map((row) => row.key)
  const allHidden = rowKeys.every((key) => hidden.has(key))
  const someHidden = rowKeys.some((key) => hidden.has(key))
  const visibleRows = rows.filter((row) => !hidden.has(row.key))

  const toggleRow = (key: string) => setHiddenKeys([...toggled(hidden, key)])
  const toggleAll = () =>
    setHiddenKeys(allHidden
      ? hiddenKeys.filter((key) => !rowKeys.includes(key))
      : [...new Set([...hiddenKeys, ...rowKeys])])

  return (
    <div className={styles.section}>
      <div className={styles.titleRow}>
        <button
          className={styles.collapseBtn}
          onClick={() => setCollapsed(!collapsed)}
          aria-expanded={!collapsed}
          aria-label={`Toggle ${title}`}
        >
          <span className={styles.chevron}>{collapsed ? '▶' : '▼'}</span>
          <span className={styles.title}>{title}</span>
        </button>
        <div ref={filterRef} className={styles.panelWrapper}>
          <button
            className={styles.filterBtn}
            onClick={toggleFilter}
            aria-label={`Filter ${title} metrics`}
          >
            ⚙
          </button>
          {filterOpen && (
            <div className={styles.panel}>
              <label className={styles.panelLabelAll}>
                <input
                  type="checkbox"
                  checked={!allHidden}
                  ref={(el) => { if (el) el.indeterminate = someHidden && !allHidden }}
                  onChange={toggleAll}
                />
                All
              </label>
              <div className={styles.panelDivider} />
              {rows.map(({ key, label }) => (
                <label key={key} className={styles.panelLabel}>
                  <input type="checkbox" checked={!hidden.has(key)} onChange={() => toggleRow(key)} />
                  {label}
                </label>
              ))}
            </div>
          )}
        </div>
      </div>
      {!collapsed && visibleRows.length > 0 && (
        <table className={styles.table}>
          <tbody>
            {visibleRows.map(({ key, label, value }) => (
              <tr key={key}>
                <td className={styles.labelCell}>{label}</td>
                <td className={styles.valueCell}>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
