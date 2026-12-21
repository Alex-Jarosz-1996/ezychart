import type { ReactNode } from 'react'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipValueType,
  type XAxisProps,
} from 'recharts'
import { INITIAL_CHART_SIZE } from '../../constants/chart'
import { AXIS_TICK_STYLE, CHART_MARGIN, TOOLTIP_CONTENT_STYLE, Y_AXIS_WIDTH } from '../../utils/chartUtils'
import { INDICATORS, lineProps, type MacdKey } from './indicatorConfig'
import type { ChartRow } from './series'
import styles from './StockChart.module.css'

const RSI_OVERBOUGHT = 70
const RSI_OVERSOLD = 30

type TooltipValue = TooltipValueType | undefined
type TooltipName = string | number | undefined

export type XAxisLayout = Pick<XAxisProps, 'tick' | 'height'>
export type LabelFormatter = (label: ReactNode) => ReactNode

const formatMacdValue = (v: TooltipValue, name: TooltipName) => [typeof v === 'number' ? v.toFixed(3) : '—', name]
const formatRsiValue = (v: TooltipValue) => [typeof v === 'number' ? v.toFixed(1) : '—', 'RSI']

interface PanelProps {
  data: ChartRow[]
  xAxis: XAxisLayout
  labelFormatter: LabelFormatter
}

interface IndicatorPanelProps extends PanelProps {
  title: string
  valueFormatter: (value: TooltipValue, name: TooltipName) => (string | number | undefined)[]
  children: ReactNode
}

function IndicatorPanel({ title, data, xAxis, labelFormatter, valueFormatter, children }: IndicatorPanelProps) {
  return (
    <div className={styles.subPanel}>
      <span className={styles.panelLabel}>{title}</span>
      <ResponsiveContainer width="100%" height="100%" initialDimension={INITIAL_CHART_SIZE}>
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

export function RsiPanel(props: PanelProps) {
  return (
    <IndicatorPanel title="RSI (14)" valueFormatter={formatRsiValue} {...props}>
      <YAxis domain={[0, 100]} ticks={[RSI_OVERSOLD, 50, RSI_OVERBOUGHT]} width={Y_AXIS_WIDTH} tickLine={false} tick={AXIS_TICK_STYLE} />
      <ReferenceLine y={RSI_OVERBOUGHT} stroke="var(--negative)" strokeDasharray="4 3" strokeWidth={1} />
      <ReferenceLine y={RSI_OVERSOLD} stroke="var(--positive)" strokeDasharray="4 3" strokeWidth={1} />
      <Line {...lineProps} dataKey="rsi" stroke={INDICATORS.rsi.color} />
    </IndicatorPanel>
  )
}

export function MacdPanel({ indicatorKey, ...props }: PanelProps & { indicatorKey: MacdKey }) {
  const { label, color } = INDICATORS[indicatorKey]
  return (
    <IndicatorPanel title={`${label} (12, 26, 9)`} valueFormatter={formatMacdValue} {...props}>
      <YAxis width={Y_AXIS_WIDTH} tickLine={false} tick={AXIS_TICK_STYLE} tickFormatter={(v: number) => v.toFixed(1)} />
      <ReferenceLine y={0} stroke="var(--border)" strokeWidth={1} />
      <Bar dataKey={`${indicatorKey}Histogram`} fill={color} opacity={0.5} isAnimationActive={false} name="Histogram" />
      <Line {...lineProps} dataKey={`${indicatorKey}Line`} stroke={color} name={label} />
      <Line {...lineProps} dataKey={`${indicatorKey}Signal`} stroke="var(--chart-signal)" name="Signal" />
    </IndicatorPanel>
  )
}
