import { useQuery } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import type { XAxisTickContentProps } from 'recharts'
import { errorMessage } from '../../api'
import { toggled } from '../../utils/sets'
import { CandlestickChart } from './CandlestickChart'
import { fmtEodTick, fmtIntradayTick, fmtTooltipLabel, getEodTicks, getIntradayTicks } from './chartAxes'
import { ChartControls } from './ChartControls'
import { MACD_PANELS, SUB_PANELS } from './indicatorConfig'
import { MacdPanel, RsiPanel, type XAxisLayout } from './IndicatorPanels'
import { PriceChart } from './PriceChart'
import { seriesQuery, toChartRows } from './series'
import styles from './StockChart.module.css'
import { formatIndicators, parseIndicators, type ChartView, type Mode } from './view'

// Intraday dates are rotated, so their labels need more room below the axis.
const X_AXIS_HEIGHT: Record<Mode, number> = { eod: 30, intraday: 56 }
const AGE_REFRESH_MS = 30_000

type Panel = 'price' | (typeof SUB_PANELS)[number]

interface Props {
  symbol: string
  view: ChartView
  onViewChange: (view: ChartView) => void
}

export function StockChart({ symbol, view, onViewChange }: Props) {
  const activeIndicators = parseIndicators(view.indicators)
  const [, setTick] = useState(0)
  const query = useQuery(seriesQuery(symbol, view))

  // Re-render periodically so the "updated N ago" label stays current.
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), AGE_REFRESH_MS)
    return () => clearInterval(id)
  }, [])

  // A refresh shows as loading too; a failed one keeps the time of the last success.
  const loading = query.isFetching
  const error = !loading && query.error ? errorMessage(query.error) : null
  const series = !loading && !error ? query.data ?? null : null
  const chartData = series ? toChartRows(series) : []

  const { mode, range, interval } = view
  const tickSet = new Set(mode === 'eod' ? getEodTicks(chartData, range) : getIntradayTicks(chartData, interval))
  const renderTick = ({ x, y, payload }: XAxisTickContentProps) => {
    const value = String(payload.value)
    if (!tickSet.has(value)) return <g />
    const rotate = mode === 'intraday'
    return (
      <g transform={`translate(${x},${y})`}>
        <text
          x={0} y={0}
          dy={rotate ? 8 : 12}
          textAnchor={rotate ? 'end' : 'middle'}
          transform={rotate ? 'rotate(-35)' : undefined}
          fontSize={11}
          fill="var(--text-secondary)"
        >
          {mode === 'eod' ? fmtEodTick(value, range) : fmtIntradayTick(value, interval)}
        </text>
      </g>
    )
  }

  const bottomPanel: Panel = SUB_PANELS.filter((key) => activeIndicators.has(key)).at(-1) ?? 'price'
  const xAxisFor = (panel: Panel): XAxisLayout =>
    panel === bottomPanel ? { tick: renderTick, height: X_AXIS_HEIGHT[mode] } : { tick: false, height: 0 }
  // Tooltip labels are the rows' dates.
  const labelFormatter = (label: ReactNode) => typeof label === 'string' ? fmtTooltipLabel(label, mode) : label

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <span className={styles.title}>Price Chart</span>
        <ChartControls
          view={view}
          onViewChange={onViewChange}
          activeIndicators={activeIndicators}
          onIndicatorToggle={(key) => onViewChange({ ...view, indicators: formatIndicators(toggled(activeIndicators, key)) })}
          refreshing={loading}
          onRefresh={() => void query.refetch()}
          lastUpdated={query.dataUpdatedAt || null}
        />
      </div>

      {loading && <div className={styles.center}>Loading…</div>}
      {error && <div className={`${styles.center} ${styles.error}`} role="alert">{error}</div>}
      {series && chartData.length === 0 && <div className={styles.center}>No chart data available.</div>}

      {series && chartData.length > 0 && (
        <div className={styles.chartStack}>
          <div className={styles.chartArea}>
            {mode === 'eod' && view.style === 'candlestick' && series.kind === 'ohlc'
              ? <CandlestickChart data={series.rows} />
              : <PriceChart data={chartData} activeIndicators={activeIndicators} xAxis={xAxisFor('price')} labelFormatter={labelFormatter} />}
          </div>

          {activeIndicators.has('rsi') && (
            <RsiPanel data={chartData} xAxis={xAxisFor('rsi')} labelFormatter={labelFormatter} />
          )}
          {MACD_PANELS.filter((key) => activeIndicators.has(key)).map((key) => (
            <MacdPanel key={key} indicatorKey={key} data={chartData} xAxis={xAxisFor(key)} labelFormatter={labelFormatter} />
          ))}
        </div>
      )}
    </div>
  )
}
