import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { fetchAll, getSession, logout } from './api.js'
import styles from './App.module.css'
import { STORAGE_KEY, THEME_KEY } from './constants.js'
import SearchBar from './components/SearchBar.jsx'
import QuoteCard from './components/SingleView/QuoteCard.jsx'
import MetricsGroup from './components/SingleView/MetricsGroup.jsx'
import ReportedFinancials from './components/SingleView/ReportedFinancials.jsx'
import CompareSearchBar from './components/CompareView/CompareSearchBar.jsx'
import CompareTable from './components/CompareView/CompareTable.jsx'
import StockChart from './components/Chart/StockChart.jsx'
import OptionsChain from './components/OptionsChain/OptionsChain.jsx'
import LoginPage from './pages/LoginPage.jsx'
import ResearchPanel from './components/Research/ResearchPanel.jsx'
import BacktestPanel from './components/Backtest/BacktestPanel.jsx'
import { SkeletonQuoteCard, SkeletonMetricsGroup } from './components/Skeleton.jsx'
import { usePersistedState } from './hooks/usePersistedState.js'

const MAX_COMPARE = 10

// The session cookie is httpOnly, so the app learns whether it is logged in by
// asking the server once on load.
const SESSION = { checking: 'checking', active: 'active', none: 'none' }

const TABS = [
  { key: 'single', label: 'Ticker' },
  { key: 'compare', label: 'Compare' },
  { key: 'chart', label: 'Chart' },
  { key: 'options', label: 'Options' },
  { key: 'backtest', label: 'Backtest' },
]

const GROUP_LABELS = {
  valuation: 'Valuation',
  returns: 'Returns',
  margins: 'Margins',
  ratios: 'Liquidity Ratios',
  debt: 'Debt',
  equity: 'Equity',
  ev: 'Enterprise Value',
  cashFlow: 'Cash Flow',
}

export default function App() {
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

  const [session, setSession] = useState(SESSION.checking)
  const [sessionExpired, setSessionExpired] = useState(false)

  useEffect(() => {
    getSession()
      .then(() => setSession(SESSION.active))
      .catch(() => setSession(SESSION.none))
  }, [])

  const handleLogin = () => {
    setSessionExpired(false)
    setSession(SESSION.active)
  }

  const handleLogout = () => {
    logout()
    setSession(SESSION.none)
  }

  const handle401 = () => {
    setSessionExpired(true)
    handleLogout()
  }

  const [tab, setTab] = useState('single')
  const tabRefs = useRef({})
  const [indicator, setIndicator] = useState({ width: 0, left: 0 })
  useEffect(() => {
    const el = tabRefs.current[tab]
    if (el) setIndicator({ width: el.offsetWidth, left: el.offsetLeft })
  }, [tab])

  const [singleLoading, setSingleLoading] = useState(false)
  const [singleError, setSingleError] = useState(null)
  const [quote, setQuote] = useState(null)
  const [financials, setFinancials] = useState(null)

  const [chartSymbol, setChartSymbol] = useState(null)
  const [optionsSymbol, setOptionsSymbol] = useState(null)

  const [compareTickers, setCompareTickers] = usePersistedState(STORAGE_KEY, [])
  const [compareData, setCompareData] = useState({})

  useEffect(() => {
    if (session !== SESSION.active) return
    compareTickers.forEach((sym) => {
      if (!compareData[sym]) loadCompareTicker(sym)
    })
  }, [session]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleSingleSearch = async (symbol) => {
    setSingleLoading(true)
    setSingleError(null)
    setQuote(null)
    setFinancials(null)
    try {
      const [q, f] = await fetchAll(symbol)
      setQuote(q)
      setFinancials(f)
    } catch (e) {
      if (e.status === 401) { handle401(); return }
      setSingleError(e.message)
    } finally {
      setSingleLoading(false)
    }
  }

  const loadCompareTicker = async (symbol) => {
    setCompareData((prev) => ({ ...prev, [symbol]: null }))
    try {
      const [q, f] = await fetchAll(symbol)
      setCompareData((prev) => ({ ...prev, [symbol]: { quote: q, financials: f } }))
    } catch (e) {
      if (e.status === 401) { handle401(); return }
      setCompareData((prev) => ({ ...prev, [symbol]: { error: e.message } }))
    }
  }

  const handleCompareAdd = (symbol) => {
    if (compareTickers.includes(symbol) || compareTickers.length >= MAX_COMPARE) return
    setCompareTickers((prev) => [...prev, symbol])
    loadCompareTicker(symbol)
  }

  const handleCompareRemove = (symbol) => {
    setCompareTickers((prev) => prev.filter((s) => s !== symbol))
    setCompareData((prev) => { const next = { ...prev }; delete next[symbol]; return next })
  }

  if (session === SESSION.checking) return null
  if (session === SESSION.none) return <LoginPage onLogin={handleLogin} sessionExpired={sessionExpired} />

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
          <SearchBar onSearch={handleSingleSearch} />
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
            ? <OptionsChain symbol={optionsSymbol} onUnauthorized={handle401} />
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
