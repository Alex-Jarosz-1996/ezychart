import type { QueryClient } from '@tanstack/react-query'
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
  stripSearchParams,
  type RouterHistory,
} from '@tanstack/react-router'
import { z } from 'zod'
import { sessionQuery } from './api'
import { logRenderError } from './api/logger'
import { App } from './App'
import { RouteError } from './components/RouteError'
import { DEFAULT_CHART_VIEW, chartViewSchema } from './features/chart/view'
import { formatTickers, parseTickers, readCompareList, saveCompareList } from './features/compare/storage'
import { NotFoundPage } from './pages/NotFoundPage'

interface RouterContext {
  queryClient: QueryClient
}

// Only a path on this site: an open redirect would let a crafted login link
// send the user anywhere after they log in.
const SAME_SITE_PATH = /^\/(?!\/)/

const loginSearchSchema = z.object({
  redirect: z.string().regex(SAME_SITE_PATH).optional().catch(undefined),
  expired: z.boolean().optional().catch(undefined),
})

const compareSearchSchema = z.object({ tickers: z.string().optional().catch(undefined) })

const optionsSearchSchema = z.object({ strike: z.number().positive().optional().catch(undefined) })

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  notFoundComponent: NotFoundPage,
})

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: loginSearchSchema,
  component: lazyRouteComponent(() => import('./pages/LoginPage'), 'LoginPage'),
})

// Every other page needs a session. The cookie is httpOnly, so the app asks the
// server; any failure to confirm one sends the user to log in (fail closed).
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async ({ context, location }) => {
    try {
      await context.queryClient.ensureQueryData(sessionQuery)
    } catch {
      throw redirect({ to: '/login', search: { redirect: location.href } })
    }
  },
  component: App,
})

const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/ticker/{-$symbol}', params: {} })
  },
})

const tickerRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/ticker/{-$symbol}',
  component: lazyRouteComponent(() => import('./pages/TickerPage'), 'TickerPage'),
})

const compareRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/compare',
  validateSearch: compareSearchSchema,
  // A list in the URL becomes the remembered one; no list reopens it.
  beforeLoad: ({ search }) => {
    if (search.tickers !== undefined) {
      saveCompareList(parseTickers(search.tickers))
      return
    }
    const saved = formatTickers(readCompareList())
    if (saved) throw redirect({ to: '/compare', search: { tickers: saved }, replace: true })
  },
  component: lazyRouteComponent(() => import('./pages/ComparePage'), 'ComparePage'),
})

const chartRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/chart/{-$symbol}',
  validateSearch: chartViewSchema,
  search: { middlewares: [stripSearchParams(DEFAULT_CHART_VIEW)] },
  component: lazyRouteComponent(() => import('./pages/ChartPage'), 'ChartPage'),
})

const optionsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/options/{-$symbol}',
  validateSearch: optionsSearchSchema,
  component: lazyRouteComponent(() => import('./pages/OptionsPage'), 'OptionsPage'),
})

const backtestRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/backtest/{-$symbol}',
  component: lazyRouteComponent(() => import('./pages/BacktestPage'), 'BacktestPage'),
})

const routeTree = rootRoute.addChildren([
  loginRoute,
  appRoute.addChildren([indexRoute, tickerRoute, compareRoute, chartRoute, optionsRoute, backtestRoute]),
])

export const createAppRouter = (queryClient: QueryClient, history: RouterHistory) =>
  createRouter({
    routeTree,
    history,
    context: { queryClient },
    // Each page fails on its own: the tabs and the research panel stay usable.
    defaultErrorComponent: RouteError,
    defaultOnCatch: (error, info) => logRenderError(error, info.componentStack),
  })

export type AppRouter = ReturnType<typeof createAppRouter>

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter
  }
}
