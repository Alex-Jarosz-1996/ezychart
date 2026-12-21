import { setupServer } from 'msw/node'

// The network boundary for tests: each test installs the handlers it needs with
// server.use(...). A request nothing handles fails the test.
export const server = setupServer()
