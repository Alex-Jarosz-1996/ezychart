import { useEffect, useRef, useState } from 'react'
import { createChart, CandlestickSeries, HistogramSeries, type MouseEventParams } from 'lightweight-charts'
import styles from './CandlestickChart.module.css'
import type { OhlcRow } from './series'

const TOOLTIP_WIDTH = 140
const TOOLTIP_OFFSET = 15
const TOOLTIP_RISE = 60

// The chart paints on a canvas, which cannot resolve var(); read each token's value.
function readColors(element: HTMLElement) {
  const style = getComputedStyle(element)
  const token = (name: string) => style.getPropertyValue(name).trim()
  return {
    text: token('--text-secondary'),
    grid: token('--chart-grid'),
    up: token('--chart-up'),
    down: token('--chart-down'),
    upVolume: token('--chart-up-volume'),
    downVolume: token('--chart-down-volume'),
  }
}

interface Tooltip {
  x: number
  y: number
  time: string
  price: number
  volume: number | undefined
}

export function CandlestickChart({ data }: { data: OhlcRow[] }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [tooltip, setTooltip] = useState<Tooltip | null>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container || !data.length) return

    const colors = readColors(container)
    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { color: 'transparent' },
        textColor: colors.text,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: colors.grid },
        horzLines: { color: colors.grid },
      },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, fixLeftEdge: true, fixRightEdge: true },
    })

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: colors.up,
      downColor: colors.down,
      borderVisible: false,
      wickUpColor: colors.up,
      wickDownColor: colors.down,
    })

    candleSeries.setData(
      data.map((d) => ({ time: d.date, open: d.open, high: d.high, low: d.low, close: d.close }))
    )

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    })

    volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } })

    volumeSeries.setData(
      data.map((d) => ({
        time: d.date,
        value: d.volume,
        color: d.close >= d.open ? colors.upVolume : colors.downVolume,
      }))
    )

    chart.timeScale().fitContent()

    const onCrosshair = (param: MouseEventParams) => {
      const candle = param.seriesData.get(candleSeries)
      // Times are the ISO date strings set above.
      if (typeof param.time !== 'string' || !param.point || !candle || !('close' in candle)) {
        setTooltip(null)
        return
      }
      const volume = param.seriesData.get(volumeSeries)

      // Flip to the left of the cursor when the tooltip would overflow the chart.
      const { x: cursorX, y: cursorY } = param.point
      const x = cursorX + TOOLTIP_OFFSET + TOOLTIP_WIDTH > container.clientWidth
        ? cursorX - TOOLTIP_WIDTH - TOOLTIP_OFFSET
        : cursorX + TOOLTIP_OFFSET

      setTooltip({
        x,
        y: Math.max(0, cursorY - TOOLTIP_RISE),
        time: param.time,
        price: candle.close,
        volume: volume && 'value' in volume ? volume.value : undefined,
      })
    }

    chart.subscribeCrosshairMove(onCrosshair)

    return () => {
      chart.unsubscribeCrosshairMove(onCrosshair)
      chart.remove()
      setTooltip(null)
    }
  }, [data])

  return (
    <div ref={containerRef} className={styles.chart}>
      {tooltip && (
        <div className={styles.tooltip} style={{ left: tooltip.x, top: tooltip.y }}>
          <div className={styles.time}>{tooltip.time}</div>
          <div>Price: <b>${tooltip.price.toFixed(2)}</b></div>
          {tooltip.volume != null && (
            <div>Volume: <b>{tooltip.volume.toLocaleString()}</b></div>
          )}
        </div>
      )}
    </div>
  )
}
