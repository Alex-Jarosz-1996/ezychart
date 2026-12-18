import { createBrowserHistory } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/global.css'
import { ErrorBoundary } from './components/ErrorBoundary'
import { createApp } from './createApp'
import { Providers } from './Providers'

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root element')

const { router, queryClient } = createApp(createBrowserHistory())

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <Providers router={router} queryClient={queryClient} />
    </ErrorBoundary>
  </StrictMode>
)
