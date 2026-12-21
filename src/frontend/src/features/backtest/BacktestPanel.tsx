import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { candlesQuery, errorMessage, runBacktest, type Candle, type PricePoint } from '../../api'
import { ErrorNotice } from '../../components/Notice'
import { BacktestChart } from './BacktestChart'
import { BacktestForm } from './BacktestForm'
import styles from './BacktestPanel.module.css'
import type { BacktestFormValues } from './strategies'
import { TradesTable } from './TradesTable'

// Enough history for the slowest default indicator to warm up several times over.
const HISTORY_RANGE = '2y'

interface RunInput {
  symbol: string
  values: BacktestFormValues
}

interface Props {
  symbol: string | undefined
  onSymbolChange: (symbol: string) => void
}

const toPricePoints = (candles: Candle[]) =>
  [...candles]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((p): PricePoint => ({ date: p.date, close: p.close, volume: p.volume ?? 0 }))

export function BacktestPanel({ symbol, onSymbolChange }: Props) {
  const queryClient = useQueryClient()
  const [input, setInput] = useState(symbol ?? '')

  const run = useMutation({
    mutationFn: async ({ symbol, values: { strategies, params } }: RunInput) => {
      const chart = await queryClient.fetchQuery(candlesQuery(symbol, HISTORY_RANGE))
      const prices = toPricePoints(chart.data)
      const selectedParams = Object.fromEntries(strategies.map((key) => [key, params[key]]))
      return { prices, response: await runBacktest(prices, strategies, selectedParams) }
    },
  })
  // A run answers for the symbol it was started on; a new symbol starts clean.
  const current = run.variables?.symbol === symbol
  const outcome = current ? run.data : undefined
  const error = current && run.error ? errorMessage(run.error) : null

  const handleSearch = (e: FormEvent) => {
    e.preventDefault()
    const next = input.trim().toUpperCase()
    if (next) onSymbolChange(next)
  }

  return (
    <div className={styles.panel}>
      <form className={styles.searchRow} onSubmit={handleSearch}>
        <input
          className={styles.input}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ticker symbol (e.g. AAPL)"
          aria-label="Ticker symbol"
          autoCapitalize="characters"
          spellCheck={false}
        />
        <button className={styles.btn} type="submit">Load</button>
      </form>

      {symbol && (
        <BacktestForm symbol={symbol} running={run.isPending} onRun={(values) => run.mutate({ symbol, values })} />
      )}

      {error && <ErrorNotice>{error}</ErrorNotice>}

      {outcome && run.variables && (
        <>
          <BacktestChart priceData={outcome.prices} results={outcome.response.results} />
          <TradesTable
            results={outcome.response.results}
            initialInvestment={run.variables.values.initialInvestment}
            buyAndHoldPct={outcome.response.buy_and_hold_pct}
          />
        </>
      )}
    </div>
  )
}
