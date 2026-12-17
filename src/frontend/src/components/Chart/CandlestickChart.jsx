import { useEffect, useRef, useState } from 'react'
import { createChart, CandlestickSeries, HistogramSeries } from 'lightweight-charts'

const UP_COLOR = '#22c55e'
const DOWN_COLOR = '#ef4444'
const UP_VOLUME_COLOR = 'rgba(34,197,94,0.3)'
const DOWN_VOLUME_COLOR = 'rgba(239,68,68,0.3)'
const TOOLTIP_WIDTH = 140
const TOOLTIP_OFFSET = 15
const TOOLTIP_RISE = 60

export default function CandlestickChart({ data }) {
  const containerRef = useRef(null)
  const [tooltip, setTooltip] = useState(null)

  useEffect(() => {
    if (!containerRef.current || !data?.length) return

    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: {
        background: { color: 'transparent' },
        textColor: 'var(--text-secondary, #9ca3af)',
      },
      grid: {
        vertLines: { color: 'rgba(128,128,128,0.15)' },
        horzLines: { color: 'rgba(128,128,128,0.15)' },
      },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, fixLeftEdge: true, fixRightEdge: true },
    })

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: UP_COLOR,
      downColor: DOWN_COLOR,
      borderVisible: false,
      wickUpColor: UP_COLOR,
      wickDownColor: DOWN_COLOR,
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
        color: d.close >= d.open ? UP_VOLUME_COLOR : DOWN_VOLUME_COLOR,
      }))
    )

    chart.timeScale().fitContent()

    const onCrosshair = (param) => {
      if (!param.time || !param.point) {
        setTooltip(null)
        return
      }
      const candle = param.seriesData.get(candleSeries)
      const volume = param.seriesData.get(volumeSeries)
      if (!candle) { setTooltip(null); return }

      // Flip to the left of the cursor when the tooltip would overflow the chart.
      const containerWidth = containerRef.current?.clientWidth ?? 0
      const { x: cursorX, y: cursorY } = param.point
      const x = cursorX + TOOLTIP_OFFSET + TOOLTIP_WIDTH > containerWidth
        ? cursorX - TOOLTIP_WIDTH - TOOLTIP_OFFSET
        : cursorX + TOOLTIP_OFFSET

      setTooltip({
        x,
        y: Math.max(0, cursorY - TOOLTIP_RISE),
        time: String(param.time),
        price: candle.close,
        volume: volume?.value,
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
    <div ref={containerRef} style={{ width: '100%', height: '100%', position: 'relative' }}>
      <style>{`a[href*="tradingview"] { display: none !important; }`}</style>
      {tooltip && (
        <div
          style={{
            position: 'absolute',
            left: tooltip.x,
            top: tooltip.y,
            padding: '8px 10px',
            borderRadius: '8px',
            fontSize: '12px',
            lineHeight: '1.6',
            pointerEvents: 'none',
            zIndex: 10,
            minWidth: '130px',
            color: '#0f172a',
            background: '#ffffff',
            border: '1px solid #cbd5e1',
          }}
        >
          <div style={{ marginBottom: '2px', color: '#475569' }}>{tooltip.time}</div>
          <div>Price: <b>${tooltip.price.toFixed(2)}</b></div>
          {tooltip.volume != null && (
            <div>Volume: <b>{tooltip.volume.toLocaleString()}</b></div>
          )}
        </div>
      )}
    </div>
  )
}
