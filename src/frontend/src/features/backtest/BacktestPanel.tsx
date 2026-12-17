import { useState, type FormEvent, type ReactNode } from 'react'
import {
  errorMessage,
  getCandlestickChart,
  runBacktest,
  type BacktestResponse,
  type PricePoint,
  type StrategyKey,
} from '../../api'
import { BacktestChart } from './BacktestChart'
import { TradesTable } from './TradesTable'
import styles from './BacktestPanel.module.css'

interface Field {
  name: string
  label: string
  min: number
  max?: number
  initial: number
}

interface Strategy {
  key: StrategyKey
  title: string
  fields: Field[]
}

type Params = Record<StrategyKey, Record<string, number>>

// Enough history for the slowest default indicator to warm up several times over.
const HISTORY_RANGE = '2y'
const DEFAULT_INVESTMENT = 10_000

const MACD_FIELDS: Field[] = [
  { name: 'fast_period',   label: 'Fast',   min: 1, initial: 12 },
  { name: 'slow_period',   label: 'Slow',   min: 2, initial: 26 },
  { name: 'signal_period', label: 'Signal', min: 1, initial: 9 },
]

const FIELDS: Record<StrategyKey, Field[]> = {
  sma: [
    { name: 'short_period', label: 'Short', min: 1, initial: 20 },
    { name: 'long_period',  label: 'Long',  min: 2, initial: 50 },
  ],
  rsi: [
    { name: 'period',     label: 'Period',     min: 2,           initial: 14 },
    { name: 'overbought', label: 'Overbought', min: 50, max: 100, initial: 70 },
    { name: 'oversold',   label: 'Oversold',   min: 0,  max: 50,  initial: 30 },
  ],
  macd: MACD_FIELDS,
  vmacd: MACD_FIELDS,
}

const STRATEGIES: Strategy[] = [
  { key: 'sma',   title: 'SMA Periods',   fields: FIELDS.sma },
  { key: 'rsi',   title: 'RSI Settings',  fields: FIELDS.rsi },
  { key: 'macd',  title: 'MACD Periods',  fields: FIELDS.macd },
  { key: 'vmacd', title: 'VMACD Periods', fields: FIELDS.vmacd },
]

const initialValues = (fields: Field[]) => Object.fromEntries(fields.map(({ name, initial }) => [name, initial]))

const INITIAL_PARAMS: Params = {
  sma: initialValues(FIELDS.sma),
  rsi: initialValues(FIELDS.rsi),
  macd: initialValues(FIELDS.macd),
  vmacd: initialValues(FIELDS.vmacd),
}

function ParamGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={styles.fieldGroup}>
      <span className={styles.label}>{title}</span>
      <div className={styles.paramRow}>{children}</div>
    </div>
  )
}

interface NumberFieldProps {
  label: string
  value: number
  min: number
  max?: number
  onChange: (value: number) => void
}

function NumberField({ label, value, min, max, onChange }: NumberFieldProps) {
  return (
    <label className={styles.paramLabel}>
      {label}
      <input
        className={styles.numInput}
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  )
}

export function BacktestPanel() {
  const [symbol, setSymbol] = useState('')
  const [input, setInput] = useState('')
  const [selectedStrategies, setSelectedStrategies] = useState<StrategyKey[]>(['sma'])
  const [params, setParams] = useState(INITIAL_PARAMS)
  const [initialInvestment, setInitialInvestment] = useState(DEFAULT_INVESTMENT)
  const [priceData, setPriceData] = useState<PricePoint[] | null>(null)
  const [results, setResults] = useState<BacktestResponse['results'] | null>(null)
  const [buyAndHoldPct, setBuyAndHoldPct] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const toggleStrategy = (strat: StrategyKey) => {
    setSelectedStrategies((prev) =>
      prev.includes(strat)
        ? prev.length > 1 ? prev.filter((s) => s !== strat) : prev
        : [...prev, strat]
    )
  }

  const setParam = (strategy: StrategyKey, name: string, value: number) =>
    setParams((prev) => ({ ...prev, [strategy]: { ...prev[strategy], [name]: value } }))

  const handleSearch = (e: FormEvent) => {
    e.preventDefault()
    const sym = input.trim().toUpperCase()
    if (sym) {
      setSymbol(sym)
      setPriceData(null)
      setResults(null)
      setError(null)
    }
  }

  const handleRun = async () => {
    if (!symbol) return
    setLoading(true)
    setError(null)
    setResults(null)
    try {
      const chart = await getCandlestickChart(symbol, HISTORY_RANGE)
      const prices = [...chart.data]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((p): PricePoint => ({ date: p.date, close: p.close, volume: p.volume ?? 0 }))

      setPriceData(prices)

      const selectedParams = Object.fromEntries(selectedStrategies.map((key) => [key, params[key]]))
      const resp = await runBacktest(prices, selectedStrategies, selectedParams)
      setResults(resp.results)
      setBuyAndHoldPct(resp.buy_and_hold_pct)
    } catch (e: unknown) {
      setError(errorMessage(e))
    }
    setLoading(false)
  }

  return (
    <div className={styles.panel}>
      <form className={styles.searchRow} onSubmit={handleSearch}>
        <input
          className={styles.input}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ticker symbol (e.g. AAPL)"
          autoCapitalize="characters"
          spellCheck={false}
        />
        <button className={styles.btn} type="submit">Load</button>
      </form>

      {symbol && (
        <div className={styles.config}>
          <span className={styles.ticker}>{symbol}</span>

          <div className={styles.fieldGroup}>
            <span className={styles.label}>Strategies</span>
            <div className={styles.checkRow}>
              {STRATEGIES.map(({ key: strat }) => (
                <label key={strat} className={styles.checkLabel}>
                  <input
                    type="checkbox"
                    checked={selectedStrategies.includes(strat)}
                    onChange={() => toggleStrategy(strat)}
                  />
                  {strat.toUpperCase()}
                </label>
              ))}
            </div>
          </div>

          {STRATEGIES.filter(({ key }) => selectedStrategies.includes(key)).map(({ key, title, fields }) => (
            <ParamGroup key={key} title={title}>
              {fields.map(({ name, label, min, max }) => (
                <NumberField
                  key={name}
                  label={label}
                  min={min}
                  max={max}
                  value={params[key][name]}
                  onChange={(value) => setParam(key, name, value)}
                />
              ))}
            </ParamGroup>
          ))}

          <ParamGroup title="Initial Investment">
            <NumberField label="Amount ($)" min={1} value={initialInvestment} onChange={setInitialInvestment} />
          </ParamGroup>

          <button className={styles.runBtn} onClick={handleRun} disabled={loading}>
            {loading ? 'Running…' : 'Run Backtest'}
          </button>
        </div>
      )}

      {error && <div className={styles.error}>{error}</div>}

      {results && priceData && (
        <>
          <BacktestChart priceData={priceData} results={results} />
          <TradesTable results={results} initialInvestment={initialInvestment} buyAndHoldPct={buyAndHoldPct} />
        </>
      )}
    </div>
  )
}
