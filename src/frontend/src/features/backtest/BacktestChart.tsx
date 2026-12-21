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
  type TooltipValueType,
} from 'recharts'
import type { ReactNode } from 'react'
import type { BacktestResponse, PricePoint } from '../../api'
import {
  AXIS_TICK_STYLE,
  CHART_MARGIN,
  TOOLTIP_CONTENT_STYLE,
  Y_AXIS_WIDTH,
  formatDollars,
  formatWholeDollars,
  niceScale,
} from '../../utils/chartUtils'
import { INITIAL_CHART_SIZE } from '../../constants/chart'
import { formatIsoDate, parseIsoDate } from '../../utils/format'
import styles from './BacktestChart.module.css'

const PROFIT_COLOR = 'var(--chart-up)'
const LOSS_COLOR   = 'var(--chart-down)'
const MARKER_SIZE = 8
const LEGEND_ITEMS = [
  { profitable: true,  label: 'Profit' },
  { profitable: false, label: 'Loss'   },
]
const LEGEND_MARKER_BOX = `-${MARKER_SIZE + 1} -${MARKER_SIZE + 1} ${2 * MARKER_SIZE + 2} ${2 * MARKER_SIZE + 2}`

interface Marker {
  id: string
  date: string
  price: number
  profitable: boolean
  isBuy: boolean
}

interface TriangleProps {
  cx: number
  cy: number
  profitable: boolean
  isBuy: boolean
}

// Buy markers point up from below the price; sell markers point down from above.
// Losing trades are hollow, so the outcome does not rest on colour alone.
function Triangle({ cx, cy, profitable, isBuy }: TriangleProps) {
  const tip = isBuy ? cy - MARKER_SIZE : cy + MARKER_SIZE
  const base = isBuy ? cy + MARKER_SIZE : cy - MARKER_SIZE
  const points = `${cx},${tip} ${cx - MARKER_SIZE},${base} ${cx + MARKER_SIZE},${base}`
  const color = profitable ? PROFIT_COLOR : LOSS_COLOR
  return <polygon points={points} fill={profitable ? color : 'none'} stroke={color} strokeWidth={2} opacity={0.9} />
}

// Uses Recharts 3 hooks to get the live axis scales and draw triangles at exact positions.
function SignalMarkers({ signals }: { signals: Marker[] }) {
  const xScale = useXAxisScale(0)
  const yScale = useYAxisScale(0)
  if (!xScale || !yScale) return null

  return (
    <g>
      {signals.map((s) => {
        const cx = xScale(s.date)
        const cy = yScale(s.price)
        if (cx == null || cy == null || isNaN(cx) || isNaN(cy)) return null
        return <Triangle key={s.id} cx={cx} cy={cy} profitable={s.profitable} isBuy={s.isBuy} />
      })}
    </g>
  )
}

const formatMonthTick = (dateStr: string) =>
  parseIsoDate(dateStr).toLocaleDateString(undefined, { month: 'short', year: '2-digit' })

interface Props {
  priceData?: PricePoint[]
  results: BacktestResponse['results']
}

export function BacktestChart({ priceData, results }: Props) {
  if (!priceData?.length) return null

  const chartData = priceData.map((p) => ({ date: p.date, price: p.close }))

  const allSignals: Marker[] = []

  Object.entries(results).forEach(([strategy, result]) => {
    // Map each buy/sell date to its trade's profit so we can colour by outcome
    const profitMap = new Map<string, number>()
    result.trades?.forEach((t) => {
      profitMap.set(`${t.buy_date}-buy`, t.profit_pct)
      profitMap.set(`${t.sell_date}-sell`, t.profit_pct)
    })

    result.signals.forEach((s) => {
      const profit = profitMap.get(`${s.date}-${s.type}`) ?? 0
      allSignals.push({
        id: `${strategy}-${s.date}-${s.type}`,
        date: s.date,
        price: s.price,
        profitable: profit >= 0,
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
            <svg className={styles.legendMarker} viewBox={LEGEND_MARKER_BOX} aria-hidden="true">
              <Triangle cx={0} cy={0} profitable={item.profitable} isBuy />
            </svg>
            {item.label}
          </span>
        ))}
      </div>
      <ResponsiveContainer width="100%" height="100%" initialDimension={INITIAL_CHART_SIZE}>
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
            formatter={(value: TooltipValueType | undefined, name: string | number | undefined) => [formatDollars(value), name]}
            labelFormatter={(label: ReactNode) => typeof label === 'string' ? formatIsoDate(label) : label}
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
