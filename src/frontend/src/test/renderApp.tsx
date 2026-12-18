import { createMemoryHistory } from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { createApp } from '../createApp'
import { Providers } from '../Providers'

// The whole app, routed from a URL, as a user would open it.
export function renderApp(url: string) {
  const { router, queryClient } = createApp(createMemoryHistory({ initialEntries: [url] }))
  const view = render(<Providers router={router} queryClient={queryClient} />)
  return { ...view, router, user: userEvent.setup() }
}

// One component with a fresh query cache, for feature tests.
export function renderWithClient(ui: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
}
