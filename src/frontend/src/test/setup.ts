import '@testing-library/jest-dom/vitest'
import { configure } from '@testing-library/react'
import { server } from './server'

// App-level tests load each page's code on first visit, which can take most of
// the default second on a busy machine. Passing waits are unaffected.
configure({ asyncUtilTimeout: 3000 })

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())
