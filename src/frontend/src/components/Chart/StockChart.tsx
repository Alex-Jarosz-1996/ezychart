import { useEffect, useState, type ReactNode } from 'react'
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ReferenceLine,
  type TooltipValueType,
  type XAxisProps,
  type XAxisTickContentProps,
} from 'recharts'
import { errorMessage, type ChartRange, type Interval } from '../../api'
import {
  AXIS_TICK_STYLE,
  CHART_MARGIN,
  TOOLTIP_CONTENT_STYLE,
  Y_AXIS_WIDTH,
  formatDollars,
  formatWholeDollars,
  niceScale,
} from '../../utils/chartUtils'
import { parseIsoDate } from '../../utils/format'
import { toggled } from '../../utils/sets'
import { CandlestickChart } from './CandlestickChart'
import { fetchSeries, toChartRows, type ChartRow, type ChartStyle, type Mode, type Series } from './series'
import styles from './StockChart.module.css'

interface Option<T extends string> {
  value: T
  label: string
}

type IndicatorKey = 'sma20' | 'sma50' | 'rsi' | 'macd' | 'vmacd'
type MacdKey = 'macd' | 'vmacd'
type Panel = 'price' | 'rsi' | MacdKey

const MODES: Option<Mode>[] = [{ value: 'eod', label: 'EOD' }, { value: 'intraday', label: 'Intraday' }]
const CHART_STYLES: Option<ChartStyle>[] = [{ value: 'line', label: 'Line' }, { value: 'candlestick', label: 'Candle' }]
const RANGES: Option<ChartRange>[] = (['1w', '1m', '3m', '6m', '1y', '2y', 'max'] as const).map((r) => ({ value: r, label: r }))
const INTERVALS: Option<Interval>[] = [{ value: 'minute', label: 'Minute' }, { value: 'hour', label: 'Hour' }]

const INDICATORS: Record<IndicatorKey, { label: string; color: string }> = {
  sma20: { label: 'SMA 20', color: '#f59e0b' },
  sma50: { label: 'SMA 50', color: '#a78bfa' },
  rsi:   { label: 'RSI',    color: '#34d399' },
  macd:  { label: 'MACD',   color: '#60a5fa' },
  vmacd: { label: 'VMACD',  color: '#34d399' },
}
const INDICATOR_OPTIONS: Option<IndicatorKey>[] = (['sma20', 'sma50', 'rsi', 'macd', 'vmacd'] as const)
  .map((value) => ({ value, label: INDICATORS[value].label }))
const PRICE_OVERLAYS = ['sma20', 'sma50'] as const
const MACD_PANELS: MacdKey[] = ['macd', 'vmacd']
// Stacked below the price chart in this order; only the lowest shows dates.
const SUB_PANELS = ['rsi', 'macd', 'vmacd'] as const

const RSI_OVERBOUGHT = 70
const RSI_OVERSOLD = 30
const SIGNAL_LINE_COLOR = '#f97316'
// Keeps volume bars in the bottom quarter, clear of the price line.
const VOLUME_HEADROOM = 4
const X_AXIS_HEIGHT = 30
const AGE_REFRESH_MS = 30_000
const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3600

function fmtTooltipLabel(dateStr: string, mode: Mode) {
  const d = new Date(dateStr)
  if (mode === 'eod')
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

function fmtEodTick(dateStr: string, range: ChartRange) {
  const date = parseIsoDate(dateStr)
  const month = date.toLocaleDateString(undefined, { month: 'short' })
  const year = String(date.getFullYear()).slice(2)
  if (range === '1m') return String(date.getDate())
  if (range === '3m' || range === '6m') return date.getMonth() === 0 ? `${month} '${year}` : month
  return `${month} '${year}`
}

function getEodTicks(rows: ChartRow[], range: ChartRange): string[] {
  const dates = rows.map((d) => d.date)
  if (range === '1w') return dates
  if (range === '1m') return dates.filter((_, i) => i % 5 === 0)
  const firstOfPeriod = (monthTest: (monthIdx: number) => boolean) => {
    const seen = new Set<string>()
    return dates.filter((dateStr) => {
      const [y, m = 1] = dateStr.split('-').map(Number)
      const monthIdx = m - 1
      if (!monthTest(monthIdx)) return false
      const key = `${y}-${monthIdx}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  if (range === '3m' || range === '6m') return firstOfPeriod(() => true)
  if (range === '1y')                   return firstOfPeriod((m) => m % 2 === 0)
  if (range === '2y')                   return firstOfPeriod((m) => m % 4 === 0)
  return firstOfPeriod((m) => m === 0 || m === 6)
}

function getIntradayTicks(rows: ChartRow[], interval: Interval): string[] {
  const seen = new Set<string>()
  return rows.map((d) => d.date).filter((dateStr) => {
    const dt = new Date(dateStr)
    const key = interval === 'minute'
      ? `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`
      : `${dt.getFullYear()}-${dt.getMonth()}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function fmtIntradayTick(dateStr: string, interval: Interval) {
  const dt = new Date(dateStr)
  if (interval === 'minute')
    return dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  const month = dt.toLocaleDateString(undefined, { month: 'short' })
  return `${month} '${String(dt.getFullYear()).slice(2)}`
}

function fmtAge(timestamp: number) {
  const secs = Math.floor((Date.now() - timestamp) / 1000)
  if (secs < SECONDS_PER_MINUTE) return 'just now'
  if (secs < SECONDS_PER_HOUR) return `${Math.floor(secs / SECONDS_PER_MINUTE)}m ago`
  return `${Math.floor(secs / SECONDS_PER_HOUR)}h ago`
}

interface ToggleGroupProps<T extends string> {
  options: Option<T>[]
  isActive: (value: T) => boolean
  onSelect: (value: T) => void
}

function ToggleGroup<T extends string>({ options, isActive, onSelect }: ToggleGroupProps<T>) {
  return (
    <div className={styles.toggleGroup}>
      {options.map(({ value, label }) => (
        <button
          key={value}
          className={`${styles.toggleBtn} ${isActive(value) ? styles.toggleBtnActive : ''}`}
          onClick={() => onSelect(value)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

const lineProps = { type: 'monotone', dot: false, isAnimationActive: false, connectNulls: false, strokeWidth: 1.5 } as const
type TooltipValue = TooltipValueType | undefined
type TooltipName = string | number | undefined

const formatMacdValue = (v: TooltipValue, name: TooltipName) => [typeof v === 'number' ? v.toFixed(3) : '—', name]
const formatRsiValue = (v: TooltipValue) => [typeof v === 'number' ? v.toFixed(1) : '—', 'RSI']

type XAxisLayout = Pick<XAxisProps, 'tick' | 'height'>
type LabelFormatter = (label: ReactNode) => ReactNode

interface IndicatorPanelProps {
  title: string
  data: ChartRow[]
  xAxis: XAxisLayout
  labelFormatter: LabelFormatter
  valueFormatter: (value: TooltipValue, name: TooltipName) => (string | number | undefined)[]
  children: ReactNode
}

function IndicatorPanel({ title, data, xAxis, labelFormatter, valueFormatter, children }: IndicatorPanelProps) {
  return (
    <div className={styles.subPanel}>
      <span className={styles.panelLabel}>{title}</span>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={CHART_MARGIN}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
          <XAxis dataKey="date" interval={0} tickLine={false} {...xAxis} />
          <Tooltip contentStyle={TOOLTIP_CONTENT_STYLE} labelFormatter={labelFormatter} formatter={valueFormatter} />
          {children}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

interface MacdPanelProps {
  indicatorKey: MacdKey
  data: ChartRow[]
  xAxis: XAxisLayout
  labelFormatter: LabelFormatter
}

function MacdPanel({ indicatorKey, data, xAxis, labelFormatter }: MacdPanelProps) {
  const { label, color } = INDICATORS[indicatorKey]
  return (
    <IndicatorPanel
      title={`${label} (12, 26, 9)`}
      data={data}
      xAxis={xAxis}
      labelFormatter={labelFormatter}
      valueFormatter={formatMacdValue}
    >
      <YAxis width={Y_AXIS_WIDTH} tickLine={false} tick={AXIS_TICK_STYLE} tickFormatter={(v: number) => v.toFixed(1)} />
      <ReferenceLine y={0} stroke="var(--border)" strokeWidth={1} />
      <Bar dataKey={`${indicatorKey}Histogram`} fill={color} opacity={0.5} isAnimationActive={false} name="Histogram" />
      <Line {...lineProps} dataKey={`${indicatorKey}Line`} stroke={color} name={label} />
      <Line {...lineProps} dataKey={`${indicatorKey}Signal`} stroke={SIGNAL_LINE_COLOR} name="Signal" />
    </IndicatorPanel>
  )
}

// What the last request returned, and which request it answered. Loading is
// "the last answer is not for the current request", so nothing needs setting
// when a request starts, and a late answer to an older one is dropped.
interface Loaded {
  requestKey: string
  paramsKey: string
  series: Series | null
  error: string | null
  fetchedAt: number | null
}

export function StockChart({ symbol }: { symbol: string }) {
  const [mode, setMode] = useState<Mode>('eod')
  const [chartStyle, setChartStyle] = useState<ChartStyle>('line')
  const [range, setRange] = useState<ChartRange>('1y')
  const [timeInterval, setTimeInterval] = useState<Interval>('minute')
  const [refreshCount, setRefreshCount] = useState(0)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [, setTick] = useState(0)
  const [activeIndicators, setActiveIndicators] = useState<ReadonlySet<IndicatorKey>>(new Set())

  // The same chart, refreshed, keeps its params key; any other change is a new chart.
  const paramsKey = [symbol, mode, chartStyle, range, timeInterval].join('|')
  const requestKey = `${paramsKey}|${refreshCount}`

  useEffect(() => {
    if (!symbol) return
    let isCurrent = true
    fetchSeries(symbol, mode, chartStyle, range, timeInterval).then(
      (series) => {
        if (isCurrent) setLoaded({ requestKey, paramsKey, series, error: null, fetchedAt: Date.now() })
      },
      (error: unknown) => {
        // A failed refresh keeps the time of the last success for this chart.
        if (isCurrent) setLoaded((prev) => ({
          requestKey,
          paramsKey,
          series: null,
          error: errorMessage(error),
          fetchedAt: prev?.paramsKey === paramsKey ? prev.fetchedAt : null,
        }))
      },
    )
    return () => { isCurrent = false }
  }, [symbol, mode, chartStyle, range, timeInterval, paramsKey, requestKey])

  // Re-render periodically so the "updated N ago" label stays current.
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), AGE_REFRESH_MS)
    return () => clearInterval(id)
  }, [])

  const loading = Boolean(symbol) && loaded?.requestKey !== requestKey
  const current = loaded?.paramsKey === paramsKey ? loaded : null
  const series = loading ? null : current?.series ?? null
  const error = loading ? null : current?.error ?? null
  const lastUpdated = current?.fetchedAt ?? null

  const chartData = series ? toChartRows(series) : []

  const tickSet = new Set(mode === 'eod' ? getEodTicks(chartData, range) : getIntradayTicks(chartData, timeInterval))

  let priceDomain: [number, number] | ['auto', 'auto'] = ['auto', 'auto']
  let priceTicks: number[] | undefined
  let volumeDomain: [number, number] = [0, 1]
  if (chartData.length) {
    const prices = chartData.map((d) => d.price).filter(Number.isFinite)
    if (prices.length) {
      const { min, max, ticks } = niceScale(Math.min(...prices), Math.max(...prices))
      priceDomain = [min, max]
      priceTicks = ticks
    }
    const maxVolume = Math.max(...chartData.map((d) => d.volume).filter(Number.isFinite))
    volumeDomain = [0, maxVolume * VOLUME_HEADROOM]
  }

  const handleModeSwitch = (next: Mode) => {
    if (next === mode) return
    setMode(next)
    setChartStyle('line')
  }

  const renderTick = ({ x, y, payload }: XAxisTickContentProps) => {
    const value = String(payload.value)
    if (!tickSet.has(value)) return <g />
    const label = mode === 'eod'
      ? fmtEodTick(value, range)
      : fmtIntradayTick(value, timeInterval)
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
          {label}
        </text>
      </g>
    )
  }

  const visibleSubPanels = SUB_PANELS.filter((key) => activeIndicators.has(key))
  const bottomPanel: Panel = visibleSubPanels.at(-1) ?? 'price'
  const xAxisFor = (panel: Panel): XAxisLayout =>
    panel === bottomPanel ? { tick: renderTick, height: X_AXIS_HEIGHT } : { tick: false, height: 0 }
  // Tooltip labels are the rows' dates.
  const labelFormatter = (label: ReactNode) => typeof label === 'string' ? fmtTooltipLabel(label, mode) : label

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <span className={styles.title}>Price Chart</span>
        <div className={styles.controls}>
          <ToggleGroup options={MODES} isActive={(m) => m === mode} onSelect={handleModeSwitch} />

          {mode === 'eod' && (
            <>
              <ToggleGroup options={CHART_STYLES} isActive={(s) => s === chartStyle} onSelect={setChartStyle} />
              <ToggleGroup options={RANGES} isActive={(r) => r === range} onSelect={setRange} />
              <ToggleGroup
                options={INDICATOR_OPTIONS}
                isActive={(key) => activeIndicators.has(key)}
                onSelect={(key) => setActiveIndicators((prev) => toggled(prev, key))}
              />
            </>
          )}

          {mode === 'intraday' && (
            <ToggleGroup options={INTERVALS} isActive={(iv) => iv === timeInterval} onSelect={setTimeInterval} />
          )}

          <button
            className={styles.refreshBtn}
            onClick={() => setRefreshCount((n) => n + 1)}
            disabled={loading}
            aria-label="Refresh chart"
          >
            ↻ Refresh
          </button>

          {lastUpdated && (
            <span className={styles.meta}>updated {fmtAge(lastUpdated)}</span>
          )}
        </div>
      </div>

      {loading && <div className={styles.center}>Loading…</div>}
      {!loading && error && <div className={`${styles.center} ${styles.error}`}>{error}</div>}

      {!loading && !error && (
        chartData.length > 0 ? (
          <div className={styles.chartStack}>
            <div className={styles.chartArea}>
              {mode === 'eod' && chartStyle === 'candlestick' && series?.kind === 'ohlc' ? (
                <CandlestickChart data={series.rows} />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartData} margin={CHART_MARGIN}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="date" interval={0} tickLine={false} {...xAxisFor('price')} />
                    <YAxis
                      yAxisId="price"
                      domain={priceDomain}
                      ticks={priceTicks}
                      tick={AXIS_TICK_STYLE}
                      tickLine={false}
                      tickFormatter={formatWholeDollars}
                      width={Y_AXIS_WIDTH}
                    />
                    <YAxis yAxisId="volume" orientation="right" hide domain={volumeDomain} />
                    <Tooltip
                      contentStyle={TOOLTIP_CONTENT_STYLE}
                      formatter={(value: TooltipValue, name: TooltipName) =>
                        name === 'volume'
                          ? [value?.toLocaleString(), 'Volume']
                          : [formatDollars(value), name === 'price' ? 'Price' : name]
                      }
                      labelFormatter={labelFormatter}
                    />
                    <Bar yAxisId="volume" dataKey="volume" fill="var(--text-secondary)" opacity={0.3} isAnimationActive={false} />
                    <Line yAxisId="price" type="monotone" dataKey="price" stroke="var(--accent)" strokeWidth={2} dot={false} isAnimationActive={false} />
                    {PRICE_OVERLAYS.filter((key) => activeIndicators.has(key)).map((key) => (
                      <Line key={key} yAxisId="price" {...lineProps} dataKey={key} stroke={INDICATORS[key].color} name={INDICATORS[key].label} />
                    ))}
                  </ComposedChart>
                </ResponsiveContainer>
              )}
            </div>

            {activeIndicators.has('rsi') && (
              <IndicatorPanel
                title="RSI (14)"
                data={chartData}
                xAxis={xAxisFor('rsi')}
                labelFormatter={labelFormatter}
                valueFormatter={formatRsiValue}
              >
                <YAxis domain={[0, 100]} ticks={[RSI_OVERSOLD, 50, RSI_OVERBOUGHT]} width={Y_AXIS_WIDTH} tickLine={false} tick={AXIS_TICK_STYLE} />
                <ReferenceLine y={RSI_OVERBOUGHT} stroke="#f87171" strokeDasharray="4 3" strokeWidth={1} />
                <ReferenceLine y={RSI_OVERSOLD} stroke="#4ade80" strokeDasharray="4 3" strokeWidth={1} />
                <Line {...lineProps} dataKey="rsi" stroke={INDICATORS.rsi.color} />
              </IndicatorPanel>
            )}

            {MACD_PANELS.filter((key) => activeIndicators.has(key)).map((key) => (
              <MacdPanel key={key} indicatorKey={key} data={chartData} xAxis={xAxisFor(key)} labelFormatter={labelFormatter} />
            ))}
          </div>
        ) : (
          <div className={styles.center}>No chart data available.</div>
        )
      )}
    </div>
  )
}
