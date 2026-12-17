import { useState, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'
import { errorMessage, fetchAll, getSession, isUnauthorized, logout, type Financials, type Quote } from './api'
import styles from './App.module.css'
import { STORAGE_KEY, THEME_KEY } from './constants'
import { SearchBar } from './components/SearchBar'
import { QuoteCard } from './components/SingleView/QuoteCard'
import { MetricsGroup } from './components/SingleView/MetricsGroup'
import { ReportedFinancials } from './components/SingleView/ReportedFinancials'
import { CompareSearchBar } from './components/CompareView/CompareSearchBar'
import { CompareTable, type CompareEntry } from './components/CompareView/CompareTable'
import { StockChart } from './components/Chart/StockChart'
import { OptionsChain } from './components/OptionsChain/OptionsChain'
import { LoginPage } from './pages/LoginPage'
import { ResearchPanel } from './components/Research/ResearchPanel'
import { BacktestPanel } from './components/Backtest/BacktestPanel'
import { SkeletonQuoteCard, SkeletonMetricsGroup } from './components/Skeleton'
import { usePersistedState } from './hooks/usePersistedState'

const MAX_COMPARE = 10

// The session cookie is httpOnly, so the app learns whether it is logged in by
// asking the server once on load.
type SessionState = 'checking' | 'active' | 'none'

type TabKey = 'single' | 'compare' | 'chart' | 'options' | 'backtest'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'single', label: 'Ticker' },
  { key: 'compare', label: 'Compare' },
  { key: 'chart', label: 'Chart' },
  { key: 'options', label: 'Options' },
  { key: 'backtest', label: 'Backtest' },
]

const GROUP_LABELS: Record<string, string | undefined> = {
  valuation: 'Valuation',
  returns: 'Returns',
  margins: 'Margins',
  ratios: 'Liquidity Ratios',
  debt: 'Debt',
  equity: 'Equity',
  ev: 'Enterprise Value',
  cashFlow: 'Cash Flow',
}

export function App() {
  const [isDark, setIsDark] = useState(() => {
    try { return localStorage.getItem(THEME_KEY) !== 'light' }
    catch { return true }
  })

  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light')
  }, [isDark])

  const toggleTheme = () => {
    const next = !isDark
    setIsDark(next)
    localStorage.setItem(THEME_KEY, next ? 'dark' : 'light')
  }

  const [session, setSession] = useState<SessionState>('checking')
  const [sessionExpired, setSessionExpired] = useState(false)

  const [tab, setTab] = useState<TabKey>('single')
  const tabRefs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({})
  const [indicator, setIndicator] = useState({ width: 0, left: 0 })
  useEffect(() => {
    const el = tabRefs.current[tab]
    if (el) setIndicator({ width: el.offsetWidth, left: el.offsetLeft })
  }, [tab])

  const [singleLoading, setSingleLoading] = useState(false)
  const [singleError, setSingleError] = useState<string | null>(null)
  const [quote, setQuote] = useState<Quote | null>(null)
  const [financials, setFinancials] = useState<Financials | null>(null)

  const [chartSymbol, setChartSymbol] = useState<string | null>(null)
  const [optionsSymbol, setOptionsSymbol] = useState<string | null>(null)

  const [compareTickers, setCompareTickers] = usePersistedState<string[]>(STORAGE_KEY, [])
  const [compareData, setCompareData] = useState<Record<string, CompareEntry | undefined>>({})

  const handleLogout = () => {
    void logout()
    setSession('none')
  }

  const handle401 = () => {
    setSessionExpired(true)
    handleLogout()
  }

  const loadCompareTicker = async (symbol: string) => {
    setCompareData((prev) => ({ ...prev, [symbol]: null }))
    try {
      const [q, f] = await fetchAll(symbol)
      setCompareData((prev) => ({ ...prev, [symbol]: { quote: q, financials: f } }))
    } catch (e: unknown) {
      if (isUnauthorized(e)) { handle401(); return }
      const error = errorMessage(e)
      setCompareData((prev) => ({ ...prev, [symbol]: { error } }))
    }
  }

  // The saved compare list loads as soon as there is a session to load it with.
  const startSession = () => {
    setSession('active')
    compareTickers.forEach((symbol) => {
      if (!compareData[symbol]) void loadCompareTicker(symbol)
    })
  }

  const handleSessionFound = useEffectEvent(startSession)

  useEffect(() => {
    let isCurrent = true
    getSession().then(
      () => { if (isCurrent) handleSessionFound() },
      () => { if (isCurrent) setSession('none') },
    )
    return () => { isCurrent = false }
  }, [])

  const handleLogin = () => {
    setSessionExpired(false)
    startSession()
  }

  const handleSingleSearch = async (symbol: string) => {
    setSingleLoading(true)
    setSingleError(null)
    setQuote(null)
    setFinancials(null)
    try {
      const [q, f] = await fetchAll(symbol)
      setQuote(q)
      setFinancials(f)
    } catch (e: unknown) {
      if (isUnauthorized(e)) handle401()
      else setSingleError(errorMessage(e))
    }
    setSingleLoading(false)
  }

  const handleCompareAdd = (symbol: string) => {
    if (compareTickers.includes(symbol) || compareTickers.length >= MAX_COMPARE) return
    setCompareTickers((prev) => [...prev, symbol])
    void loadCompareTicker(symbol)
  }

  const handleCompareRemove = (symbol: string) => {
    setCompareTickers((prev) => prev.filter((s) => s !== symbol))
    setCompareData((prev) => { const next = { ...prev }; delete next[symbol]; return next })
  }

  if (session === 'checking') return null
  if (session === 'none') return <LoginPage onLogin={handleLogin} sessionExpired={sessionExpired} />

  return (
    <>
    <div className={styles.app}>
      <div className={styles.header}>
        <div className={styles.title}>EzyChart</div>
        <div className={styles.headerActions}>
          <button className={styles.themeBtn} onClick={toggleTheme}>
            {isDark ? 'Light mode' : 'Dark mode'}
          </button>
          <button className={styles.logoutBtn} onClick={handleLogout}>
            Log out
          </button>
        </div>
      </div>

      <div className={styles.tabs}>
        <div
          className={styles.tabIndicator}
          style={{ width: indicator.width, transform: `translateX(${indicator.left}px)` }}
        />
        {TABS.map(({ key, label }) => (
          <button
            key={key}
            ref={el => { tabRefs.current[key] = el }}
            className={`${styles.tab} ${tab === key ? styles.tabActive : ''}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'single' && (
        <div key="single" className={styles.tabContent}>
          <SearchBar onSearch={(symbol) => void handleSingleSearch(symbol)} />
          {singleLoading && (
            <>
              <SkeletonQuoteCard />
              <SkeletonMetricsGroup rows={5} />
              <SkeletonMetricsGroup rows={4} />
              <SkeletonMetricsGroup rows={6} />
            </>
          )}
          {singleError && <div className={styles.error}>{singleError}</div>}
          {quote && <QuoteCard quote={quote} />}
          {financials && (
            <>
              {Object.entries(financials.metrics).map(([group, data]) => (
                <MetricsGroup key={group} title={GROUP_LABELS[group] || group} data={data} />
              ))}
              <ReportedFinancials reported={financials.reported} />
            </>
          )}
          {!singleLoading && !quote && !singleError && (
            <div className={styles.empty}>Search for a ticker to get started.</div>
          )}
        </div>
      )}

      {tab === 'chart' && (
        <div key="chart" className={styles.tabContent}>
          <SearchBar onSearch={setChartSymbol} />
          {chartSymbol
            ? <StockChart symbol={chartSymbol} />
            : <div className={styles.empty}>Search for a ticker to view its chart.</div>
          }
        </div>
      )}

      {tab === 'options' && (
        <div key="options" className={styles.tabContent}>
          <SearchBar onSearch={setOptionsSymbol} />
          {optionsSymbol
            ? <OptionsChain key={optionsSymbol} symbol={optionsSymbol} onUnauthorized={handle401} />
            : <div className={styles.empty}>Search for a ticker to view its options chain.</div>
          }
        </div>
      )}

      {tab === 'compare' && (
        <div key="compare" className={styles.tabContent}>
          <CompareSearchBar onAdd={handleCompareAdd} count={compareTickers.length} max={MAX_COMPARE} />
          {compareTickers.length === 0 ? (
            <div className={styles.empty}>Add up to {MAX_COMPARE} tickers to compare them.</div>
          ) : (
            <CompareTable tickers={compareTickers} data={compareData} onRemove={handleCompareRemove} />
          )}
        </div>
      )}
      {tab === 'backtest' && (
        <div key="backtest" className={styles.tabContent}>
          <BacktestPanel />
        </div>
      )}
    </div>
    <ResearchPanel />
    </>
  )
}
