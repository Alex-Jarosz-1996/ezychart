import { useQueryClient } from '@tanstack/react-query'
import { Outlet, useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { logout } from './api'
import styles from './App.module.css'
import { HrefLink } from './components/HrefLink'
import { THEME_KEY } from './constants/storageKeys'
import { ResearchPanel } from './features/research/ResearchPanel'

type TabKey = 'ticker' | 'compare' | 'chart' | 'options' | 'backtest'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'ticker', label: 'Ticker' },
  { key: 'compare', label: 'Compare' },
  { key: 'chart', label: 'Chart' },
  { key: 'options', label: 'Options' },
  { key: 'backtest', label: 'Backtest' },
]

const tabFor = (pathname: string) => TABS.find(({ key }) => pathname === `/${key}` || pathname.startsWith(`/${key}/`))?.key

function useTheme() {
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

  return { isDark, toggleTheme }
}

// The layout shell: header, tabs and the current page.
export function App() {
  const { isDark, toggleTheme } = useTheme()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  // The location the page on screen is for, not one still loading.
  const location = useRouterState({ select: (state) => state.resolvedLocation ?? state.location })
  const tab = tabFor(location.pathname)

  // Each tab reopens where it was last left: symbol, range, filters and all.
  const [lastHref, setLastHref] = useState<Partial<Record<TabKey, string>>>({})
  if (tab && lastHref[tab] !== location.href) setLastHref({ ...lastHref, [tab]: location.href })

  const tabRefs = useRef<Partial<Record<TabKey, HTMLAnchorElement | null>>>({})
  const [indicator, setIndicator] = useState({ width: 0, left: 0 })
  useEffect(() => {
    const el = tab && tabRefs.current[tab]
    if (el) setIndicator({ width: el.offsetWidth, left: el.offsetLeft })
  }, [tab])

  const handleLogout = () => {
    void logout()
    queryClient.clear()
    void navigate({ to: '/login' })
  }

  return (
    <>
      <div className={styles.app}>
        <header className={styles.header}>
          <div className={styles.title}>EzyChart</div>
          <div className={styles.headerActions}>
            <button className={styles.themeBtn} onClick={toggleTheme}>
              {isDark ? 'Light mode' : 'Dark mode'}
            </button>
            <button className={styles.logoutBtn} onClick={handleLogout}>
              Log out
            </button>
          </div>
        </header>

        <nav className={styles.tabs} aria-label="Views">
          <div
            className={styles.tabIndicator}
            style={{ width: indicator.width, transform: `translateX(${indicator.left}px)` }}
          />
          {TABS.map(({ key, label }) => (
            <HrefLink
              key={key}
              ref={(el) => { tabRefs.current[key] = el }}
              href={lastHref[key] ?? `/${key}`}
              className={`${styles.tab} ${tab === key ? styles.tabActive : ''}`}
              aria-current={tab === key ? 'page' : undefined}
            >
              {label}
            </HrefLink>
          ))}
        </nav>

        <main key={tab} className={styles.tabContent}>
          <Outlet />
        </main>
      </div>
      <ResearchPanel />
    </>
  )
}
