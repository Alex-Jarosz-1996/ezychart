import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  useXAxisScale,
  useYAxisScale,
} from 'recharts'
import {
  AXIS_TICK_STYLE,
  CHART_MARGIN,
  TOOLTIP_CONTENT_STYLE,
  Y_AXIS_WIDTH,
  formatDollars,
  formatWholeDollars,
  niceScale,
} from '../../utils/chartUtils.js'
import { formatIsoDate, parseIsoDate } from '../../utils/format.js'
import styles from './BacktestChart.module.css'

const PROFIT_COLOR = '#22c55e'
const LOSS_COLOR   = '#ef4444'
const LEGEND_ITEMS = [
  { fill: PROFIT_COLOR, label: 'Profit' },
  { fill: LOSS_COLOR,   label: 'Loss'   },
]
const MARKER_SIZE = 8

// Buy markers point up from below the price; sell markers point down from above.
function Triangle({ cx, cy, fill, isBuy }) {
  const tip = isBuy ? cy - MARKER_SIZE : cy + MARKER_SIZE
  const base = isBuy ? cy + MARKER_SIZE : cy - MARKER_SIZE
  const points = `${cx},${tip} ${cx - MARKER_SIZE},${base} ${cx + MARKER_SIZE},${base}`
  return <polygon points={points} fill={fill} opacity={0.9} />
}

// Uses Recharts 3 hooks to get the live axis scales and draw triangles at exact positions.
function SignalMarkers({ signals }) {
  const xScale = useXAxisScale(0)
  const yScale = useYAxisScale(0)
  if (!xScale || !yScale) return null

  const bw = xScale.bandwidth ? xScale.bandwidth() / 2 : 0

  return (
    <g>
      {signals.map((s, i) => {
        const cx = xScale(s.date) + bw
        const cy = yScale(s.price)
        if (cx == null || cy == null || isNaN(cx) || isNaN(cy)) return null
        return <Triangle key={i} cx={cx} cy={cy} fill={s.fill} isBuy={s.isBuy} />
      })}
    </g>
  )
}

const formatMonthTick = (dateStr) =>
  parseIsoDate(dateStr).toLocaleDateString(undefined, { month: 'short', year: '2-digit' })

export default function BacktestChart({ priceData, results }) {
  if (!priceData?.length) return null

  const chartData = priceData.map((p) => ({ date: p.date, price: p.close }))

  const allSignals = []

  Object.values(results).forEach((result) => {
    // Map each buy/sell date to its trade's profit so we can colour by outcome
    const profitMap = new Map()
    result.trades?.forEach((t) => {
      profitMap.set(`${t.buy_date}-buy`, t.profit_pct)
      profitMap.set(`${t.sell_date}-sell`, t.profit_pct)
    })

    result.signals.forEach((s) => {
      const profit = profitMap.get(`${s.date}-${s.type}`) ?? 0
      allSignals.push({
        date: s.date,
        price: s.price,
        fill: profit >= 0 ? PROFIT_COLOR : LOSS_COLOR,
        isBuy: s.type === 'buy',
      })
    })
  })

  const prices = priceData.map((p) => p.close).filter(Number.isFinite)
  const { min, max, ticks: priceTicks } = niceScale(Math.min(...prices), Math.max(...prices))

  return (
    <div className={styles.chartWrap}>
      <div className={styles.legend}>
        {LEGEND_ITEMS.map((item) => (
          <span key={item.label} className={styles.legendItem}>
            <span className={styles.legendDot} style={{ background: item.fill }} />
            {item.label}
          </span>
        ))}
      </div>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={chartData} margin={CHART_MARGIN}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
          <XAxis
            dataKey="date"
            interval="preserveStartEnd"
            tickLine={false}
            tick={AXIS_TICK_STYLE}
            tickFormatter={formatMonthTick}
          />
          <YAxis
            domain={[min, max]}
            ticks={priceTicks}
            tick={AXIS_TICK_STYLE}
            tickLine={false}
            tickFormatter={formatWholeDollars}
            width={Y_AXIS_WIDTH}
          />
          <Tooltip
            contentStyle={TOOLTIP_CONTENT_STYLE}
            formatter={(value, name) => [formatDollars(value), name]}
            labelFormatter={formatIsoDate}
          />
          <Line
            type="monotone"
            dataKey="price"
            stroke="var(--accent)"
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
          <SignalMarkers signals={allSignals} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
