import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import type { RouterHistory } from '@tanstack/react-router'
import { isUnauthorized, logout, sessionQuery } from './api'
import { createAppRouter } from './router'

// Revisiting a view within a minute reuses its data instead of spending API quota.
const STALE_MS = 60_000

// The composition root: one query cache and one router per app instance.
export function createApp(history: RouterHistory) {
  // Any request the server refuses for want of a session ends it here, wherever it came from.
  const expireSession = (error: unknown) => {
    if (!isUnauthorized(error) || router.state.location.pathname === '/login') return
    void logout()
    queryClient.removeQueries({ queryKey: sessionQuery.queryKey })
    void router.navigate({ to: '/login', search: { expired: true, redirect: router.state.location.href } })
  }

  const queryClient = new QueryClient({
    queryCache: new QueryCache({ onError: expireSession }),
    mutationCache: new MutationCache({ onError: expireSession }),
    // No retries and no refetch on focus: as before, each view asks once.
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: STALE_MS } },
  })
  const router = createAppRouter(queryClient, history)
  return { router, queryClient }
}
