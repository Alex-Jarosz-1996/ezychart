import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipValueType,
} from 'recharts'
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
import { INDICATORS, PRICE_OVERLAYS, lineProps, type IndicatorKey } from './indicatorConfig'
import type { LabelFormatter, XAxisLayout } from './IndicatorPanels'
import type { ChartRow } from './series'

// Keeps volume bars in the bottom quarter, clear of the price line.
const VOLUME_HEADROOM = 4

type TooltipValue = TooltipValueType | undefined
type TooltipName = string | number | undefined

interface Props {
  data: ChartRow[]
  activeIndicators: ReadonlySet<IndicatorKey>
  xAxis: XAxisLayout
  labelFormatter: LabelFormatter
}

function priceScale(data: ChartRow[]) {
  const prices = data.map((d) => d.price).filter(Number.isFinite)
  if (!prices.length) return { domain: ['auto', 'auto'] as const, ticks: undefined }
  const { min, max, ticks } = niceScale(Math.min(...prices), Math.max(...prices))
  return { domain: [min, max] as const, ticks }
}

export function PriceChart({ data, activeIndicators, xAxis, labelFormatter }: Props) {
  const price = priceScale(data)
  const maxVolume = Math.max(...data.map((d) => d.volume).filter(Number.isFinite))

  return (
    <ResponsiveContainer width="100%" height="100%" initialDimension={INITIAL_CHART_SIZE}>
      <ComposedChart data={data} margin={CHART_MARGIN}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
        <XAxis dataKey="date" interval={0} tickLine={false} {...xAxis} />
        <YAxis
          yAxisId="price"
          domain={[...price.domain]}
          ticks={price.ticks}
          tick={AXIS_TICK_STYLE}
          tickLine={false}
          tickFormatter={formatWholeDollars}
          width={Y_AXIS_WIDTH}
        />
        <YAxis yAxisId="volume" orientation="right" hide domain={[0, maxVolume * VOLUME_HEADROOM]} />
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
  )
}
