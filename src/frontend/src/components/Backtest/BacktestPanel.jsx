import { useState } from 'react'
import { getCandlestickChart, runBacktest } from '../../api.js'
import BacktestChart from './BacktestChart.jsx'
import TradesTable from './TradesTable.jsx'
import styles from './BacktestPanel.module.css'

// Enough history for the slowest default indicator to warm up several times over.
const HISTORY_RANGE = '2y'
const DEFAULT_INVESTMENT = 10_000

const MACD_FIELDS = [
  { name: 'fast_period',   label: 'Fast',   min: 1, initial: 12 },
  { name: 'slow_period',   label: 'Slow',   min: 2, initial: 26 },
  { name: 'signal_period', label: 'Signal', min: 1, initial: 9 },
]

const STRATEGIES = [
  { key: 'sma', title: 'SMA Periods', fields: [
    { name: 'short_period', label: 'Short', min: 1, initial: 20 },
    { name: 'long_period',  label: 'Long',  min: 2, initial: 50 },
  ] },
  { key: 'rsi', title: 'RSI Settings', fields: [
    { name: 'period',     label: 'Period',     min: 2,           initial: 14 },
    { name: 'overbought', label: 'Overbought', min: 50, max: 100, initial: 70 },
    { name: 'oversold',   label: 'Oversold',   min: 0,  max: 50,  initial: 30 },
  ] },
  { key: 'macd',  title: 'MACD Periods',  fields: MACD_FIELDS },
  { key: 'vmacd', title: 'VMACD Periods', fields: MACD_FIELDS },
]

const INITIAL_PARAMS = Object.fromEntries(STRATEGIES.map(({ key, fields }) => [
  key,
  Object.fromEntries(fields.map(({ name, initial }) => [name, initial])),
]))

function ParamGroup({ title, children }) {
  return (
    <div className={styles.fieldGroup}>
      <span className={styles.label}>{title}</span>
      <div className={styles.paramRow}>{children}</div>
    </div>
  )
}

function NumberField({ label, value, min, max, onChange }) {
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

export default function BacktestPanel({ token }) {
  const [symbol, setSymbol] = useState('')
  const [input, setInput] = useState('')
  const [selectedStrategies, setSelectedStrategies] = useState(['sma'])
  const [params, setParams] = useState(INITIAL_PARAMS)
  const [initialInvestment, setInitialInvestment] = useState(DEFAULT_INVESTMENT)
  const [priceData, setPriceData] = useState(null)
  const [results, setResults] = useState(null)
  const [buyAndHoldPct, setBuyAndHoldPct] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  const toggleStrategy = (strat) => {
    setSelectedStrategies((prev) =>
      prev.includes(strat)
        ? prev.length > 1 ? prev.filter((s) => s !== strat) : prev
        : [...prev, strat]
    )
  }

  const setParam = (strategy, name, value) =>
    setParams((prev) => ({ ...prev, [strategy]: { ...prev[strategy], [name]: value } }))

  const handleSearch = (e) => {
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
      const chart = await getCandlestickChart(symbol, token, HISTORY_RANGE)
      const prices = [...chart.data]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((p) => ({ date: p.date, close: p.close, volume: p.volume ?? 0 }))

      setPriceData(prices)

      const selectedParams = Object.fromEntries(selectedStrategies.map((key) => [key, params[key]]))
      const resp = await runBacktest(prices, selectedStrategies, selectedParams, token)
      setResults(resp.results)
      setBuyAndHoldPct(resp.buy_and_hold_pct ?? null)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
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
