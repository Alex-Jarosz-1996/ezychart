import { useState, useEffect, useCallback, useMemo } from 'react'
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
} from 'recharts'
import { getCandlestickChart, getEODChart, getIntradayChart } from '../../api.js'
import {
  AXIS_TICK_STYLE,
  CHART_MARGIN,
  TOOLTIP_CONTENT_STYLE,
  Y_AXIS_WIDTH,
  formatDollars,
  formatWholeDollars,
  niceScale,
} from '../../utils/chartUtils.js'
import { parseIsoDate } from '../../utils/format.js'
import { calcSMA, calcRSI, calcMACD, calcVMACD } from '../../utils/indicators.js'
import { toggled } from '../../utils/sets.js'
import CandlestickChart from './CandlestickChart.jsx'
import styles from './StockChart.module.css'

const MODES = [{ value: 'eod', label: 'EOD' }, { value: 'intraday', label: 'Intraday' }]
const CHART_STYLES = [{ value: 'line', label: 'Line' }, { value: 'candlestick', label: 'Candle' }]
const RANGES = ['1w', '1m', '3m', '6m', '1y', '2y', 'max'].map((r) => ({ value: r, label: r }))
const INTERVALS = [{ value: 'minute', label: 'Minute' }, { value: 'hour', label: 'Hour' }]

const INDICATORS = [
  { value: 'sma20', label: 'SMA 20', color: '#f59e0b' },
  { value: 'sma50', label: 'SMA 50', color: '#a78bfa' },
  { value: 'rsi',   label: 'RSI',    color: '#34d399' },
  { value: 'macd',  label: 'MACD',   color: '#60a5fa' },
  { value: 'vmacd', label: 'VMACD',  color: '#34d399' },
]
const indicator = (value) => INDICATORS.find((i) => i.value === value)
const PRICE_OVERLAYS = ['sma20', 'sma50'].map(indicator)
// Stacked below the price chart in this order; only the lowest shows dates.
const SUB_PANELS = ['rsi', 'macd', 'vmacd']

const RSI_OVERBOUGHT = 70
const RSI_OVERSOLD = 30
const SIGNAL_LINE_COLOR = '#f97316'
// Keeps volume bars in the bottom quarter, clear of the price line.
const VOLUME_HEADROOM = 4
const X_AXIS_HEIGHT = 30
const AGE_REFRESH_MS = 30_000
const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3600

function fmtTooltipLabel(dateStr, mode) {
  const d = new Date(dateStr)
  if (mode === 'eod')
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

function fmtEodTick(dateStr, range) {
  const date = parseIsoDate(dateStr)
  const month = date.toLocaleDateString(undefined, { month: 'short' })
  const year = String(date.getFullYear()).slice(2)
  if (range === '1m') return String(date.getDate())
  if (range === '3m' || range === '6m') return date.getMonth() === 0 ? `${month} '${year}` : month
  return `${month} '${year}`
}

function getEodTicks(data, range) {
  if (!data?.length) return []
  const dates = data.map((d) => d.date)
  if (range === '1w') return dates
  if (range === '1m') return dates.filter((_, i) => i % 5 === 0)
  const firstOfPeriod = (monthTest) => {
    const seen = new Set()
    return dates.filter((dateStr) => {
      const [y, m] = dateStr.split('-').map(Number)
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

function getIntradayTicks(data, interval) {
  if (!data?.length) return []
  const seen = new Set()
  return data.map((d) => d.date).filter((dateStr) => {
    const dt = new Date(dateStr)
    const key = interval === 'minute'
      ? `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`
      : `${dt.getFullYear()}-${dt.getMonth()}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function fmtIntradayTick(dateStr, interval) {
  const dt = new Date(dateStr)
  if (interval === 'minute')
    return dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  const month = dt.toLocaleDateString(undefined, { month: 'short' })
  return `${month} '${String(dt.getFullYear()).slice(2)}`
}

function fmtAge(timestamp) {
  const secs = Math.floor((Date.now() - timestamp) / 1000)
  if (secs < SECONDS_PER_MINUTE) return 'just now'
  if (secs < SECONDS_PER_HOUR) return `${Math.floor(secs / SECONDS_PER_MINUTE)}m ago`
  return `${Math.floor(secs / SECONDS_PER_HOUR)}h ago`
}

function ToggleGroup({ options, isActive, onSelect }) {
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

const lineProps = { type: 'monotone', dot: false, isAnimationActive: false, connectNulls: false, strokeWidth: 1.5 }
const formatMacdValue = (v, name) => [v != null ? v.toFixed(3) : '—', name]
const formatRsiValue = (v) => [v != null ? v.toFixed(1) : '—', 'RSI']

function IndicatorPanel({ title, data, xAxis, labelFormatter, valueFormatter, children }) {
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

function MacdPanel({ indicatorKey, data, xAxis, labelFormatter }) {
  const { label, color } = indicator(indicatorKey)
  return (
    <IndicatorPanel
      title={`${label} (12, 26, 9)`}
      data={data}
      xAxis={xAxis}
      labelFormatter={labelFormatter}
      valueFormatter={formatMacdValue}
    >
      <YAxis width={Y_AXIS_WIDTH} tickLine={false} tick={AXIS_TICK_STYLE} tickFormatter={(v) => v.toFixed(1)} />
      <ReferenceLine y={0} stroke="var(--border)" strokeWidth={1} />
      <Bar dataKey={`${indicatorKey}Histogram`} fill={color} opacity={0.5} isAnimationActive={false} name="Histogram" />
      <Line {...lineProps} dataKey={`${indicatorKey}Line`} stroke={color} name={label} />
      <Line {...lineProps} dataKey={`${indicatorKey}Signal`} stroke={SIGNAL_LINE_COLOR} name="Signal" />
    </IndicatorPanel>
  )
}

export default function StockChart({ symbol, token }) {
  const [mode, setMode] = useState('eod')
  const [chartStyle, setChartStyle] = useState('line')
  const [range, setRange] = useState('1y')
  const [timeInterval, setTimeInterval] = useState('minute')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [lastUpdated, setLastUpdated] = useState(null)
  const [, setTick] = useState(0)
  const [activeIndicators, setActiveIndicators] = useState(new Set())

  const load = useCallback(async () => {
    if (!symbol) return
    setLoading(true)
    setError(null)
    try {
      const result = mode === 'eod'
        ? await (chartStyle === 'candlestick' ? getCandlestickChart : getEODChart)(symbol, token, range)
        : await getIntradayChart(symbol, token, timeInterval)
      setData([...result.data].sort((a, b) => a.date.localeCompare(b.date)))
      setLastUpdated(Date.now())
    } catch (e) {
      setError(e.message)
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [symbol, token, mode, chartStyle, range, timeInterval])

  useEffect(() => {
    setData(null)
    setLastUpdated(null)
    load()
  }, [load])

  // Re-render periodically so the "updated N ago" label stays current.
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), AGE_REFRESH_MS)
    return () => clearInterval(id)
  }, [])

  const priceField = mode === 'eod' ? 'price' : 'close'

  const chartData = useMemo(() => {
    if (!data?.length) return []
    const closes  = data.map(d => d[priceField])
    const volumes = data.map(d => d.volume ?? 0)
    const sma20 = calcSMA(closes, 20)
    const sma50 = calcSMA(closes, 50)
    const rsi   = calcRSI(closes, 14)
    const macd  = calcMACD(closes)
    const vmacd = calcVMACD(closes, volumes)
    return data.map((d, i) => ({
      ...d,
      sma20: sma20[i],
      sma50: sma50[i],
      rsi:   rsi[i],
      macdLine:       macd[i].macd,
      macdSignal:     macd[i].signal,
      macdHistogram:  macd[i].histogram,
      vmacdLine:      vmacd[i].macd,
      vmacdSignal:    vmacd[i].signal,
      vmacdHistogram: vmacd[i].histogram,
    }))
  }, [data, priceField])

  const tickSet = data
    ? new Set(mode === 'eod' ? getEodTicks(data, range) : getIntradayTicks(data, timeInterval))
    : null

  let priceDomain = ['auto', 'auto']
  let priceTicks
  let volumeDomain = [0, 1]
  if (data?.length) {
    const prices = data.map((d) => d[priceField]).filter(Number.isFinite)
    if (prices.length) {
      const { min, max, ticks } = niceScale(Math.min(...prices), Math.max(...prices))
      priceDomain = [min, max]
      priceTicks = ticks
    }
    const maxVolume = Math.max(...data.map((d) => d.volume).filter(Number.isFinite))
    volumeDomain = [0, maxVolume * VOLUME_HEADROOM]
  }

  const handleModeSwitch = (next) => {
    if (next === mode) return
    setMode(next)
    setChartStyle('line')
  }

  const renderTick = ({ x, y, payload }) => {
    if (tickSet && !tickSet.has(payload.value)) return <g />
    const label = mode === 'eod'
      ? fmtEodTick(payload.value, range)
      : fmtIntradayTick(payload.value, timeInterval)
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
  const bottomPanel = visibleSubPanels.at(-1) ?? 'price'
  const xAxisFor = (panel) =>
    panel === bottomPanel ? { tick: renderTick, height: X_AXIS_HEIGHT } : { tick: false, height: 0 }
  const labelFormatter = (d) => fmtTooltipLabel(d, mode)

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
                options={INDICATORS}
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
            onClick={load}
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
              {mode === 'eod' && chartStyle === 'candlestick' ? (
                <CandlestickChart data={chartData} />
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
                      formatter={(value, name) =>
                        name === 'volume'
                          ? [value.toLocaleString(), 'Volume']
                          : [formatDollars(value), name === priceField ? 'Price' : name]
                      }
                      labelFormatter={labelFormatter}
                    />
                    <Bar yAxisId="volume" dataKey="volume" fill="var(--text-secondary)" opacity={0.3} isAnimationActive={false} />
                    <Line yAxisId="price" type="monotone" dataKey={priceField} stroke="var(--accent)" strokeWidth={2} dot={false} isAnimationActive={false} />
                    {PRICE_OVERLAYS.filter(({ value }) => activeIndicators.has(value)).map(({ value, label, color }) => (
                      <Line key={value} yAxisId="price" {...lineProps} dataKey={value} stroke={color} name={label} />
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
                <Line {...lineProps} dataKey="rsi" stroke={indicator('rsi').color} />
              </IndicatorPanel>
            )}

            {['macd', 'vmacd'].filter((key) => activeIndicators.has(key)).map((key) => (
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
