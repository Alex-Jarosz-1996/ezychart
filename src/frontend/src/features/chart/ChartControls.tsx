import { CHART_RANGES, INTERVALS, type ChartRange, type Interval } from '../../api'
import { fmtAge } from './chartAxes'
import { INDICATORS, INDICATOR_KEYS, type IndicatorKey } from './indicatorConfig'
import styles from './StockChart.module.css'
import { ToggleGroup, type Option } from './ToggleGroup'
import type { ChartStyle, ChartView, Mode } from './view'

const MODE_OPTIONS: Option<Mode>[] = [{ value: 'eod', label: 'EOD' }, { value: 'intraday', label: 'Intraday' }]
const STYLE_OPTIONS: Option<ChartStyle>[] = [{ value: 'line', label: 'Line' }, { value: 'candlestick', label: 'Candle' }]
const RANGE_OPTIONS: Option<ChartRange>[] = CHART_RANGES.map((r) => ({ value: r, label: r }))
const INTERVAL_OPTIONS: Option<Interval>[] = INTERVALS.map((iv) => ({ value: iv, label: iv === 'minute' ? 'Minute' : 'Hour' }))
const INDICATOR_OPTIONS: Option<IndicatorKey>[] = INDICATOR_KEYS.map((value) => ({ value, label: INDICATORS[value].label }))

interface Props {
  view: ChartView
  onViewChange: (view: ChartView) => void
  activeIndicators: ReadonlySet<IndicatorKey>
  onIndicatorToggle: (key: IndicatorKey) => void
  refreshing: boolean
  onRefresh: () => void
  lastUpdated: number | null
}

export function ChartControls({ view, onViewChange, activeIndicators, onIndicatorToggle, refreshing, onRefresh, lastUpdated }: Props) {
  // A new mode starts from the line chart, the one style both modes have.
  const handleModeSwitch = (mode: Mode) => {
    if (mode !== view.mode) onViewChange({ ...view, mode, style: 'line' })
  }

  return (
    <div className={styles.controls}>
      <ToggleGroup options={MODE_OPTIONS} isActive={(m) => m === view.mode} onSelect={handleModeSwitch} />

      {view.mode === 'eod' && (
        <>
          <ToggleGroup options={STYLE_OPTIONS} isActive={(s) => s === view.style} onSelect={(style) => onViewChange({ ...view, style })} />
          <ToggleGroup options={RANGE_OPTIONS} isActive={(r) => r === view.range} onSelect={(range) => onViewChange({ ...view, range })} />
          <ToggleGroup options={INDICATOR_OPTIONS} isActive={(key) => activeIndicators.has(key)} onSelect={onIndicatorToggle} />
        </>
      )}

      {view.mode === 'intraday' && (
        <ToggleGroup options={INTERVAL_OPTIONS} isActive={(iv) => iv === view.interval} onSelect={(interval) => onViewChange({ ...view, interval })} />
      )}

      <button className={styles.refreshBtn} onClick={onRefresh} disabled={refreshing} aria-label="Refresh chart">
        ↻ Refresh
      </button>

      {lastUpdated && <span className={styles.meta}>updated {fmtAge(lastUpdated)}</span>}
    </div>
  )
}
