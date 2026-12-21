import path from 'node:path'

import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests run against the real Docker stack — nginx, the Go gateway,
 * FastAPI, the backtest service and Redis — rather than a mocked frontend.
 *
 * That is deliberate. The bugs this suite exists to catch live in the wiring
 * between those pieces: a gateway serving cached responses without auth, an
 * nginx config that cannot start, a session-expiry path that never fires. A
 * frontend-only harness with stubbed network calls would pass through all of
 * them.
 */
export default defineConfig({
  testDir: './e2e',
  // The stack talks to live market-data APIs, so a slow upstream should not be
  // mistaken for a broken app.
  timeout: 60_000,
  expect: { timeout: 15_000 },

  fullyParallel: false, // one browser at a time keeps the shared backend quota sane
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',

  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // The production config serves a certificate for the real domain, so a
    // local HTTPS run would otherwise fail verification.
    ignoreHTTPSErrors: true,
  },

  projects: [
    // Runs first and authenticates once; everything else reuses the session.
    { name: 'setup', testMatch: /.*\.setup\.ts/ },
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        storageState: path.resolve(import.meta.dirname, 'e2e/.auth/user.json'),
      },
      dependencies: ['setup'],
    },
  ],

  // Brings the stack up if it is not already running. --wait blocks until every
  // container reports healthy, so the tests never race the backend's startup.
  //
  // Run from the repository root with no -f flag on purpose: naming a compose
  // file explicitly stops docker compose auto-loading
  // docker-compose.override.yml, which is what supplies the plain-HTTP dev
  // config. Without it the frontend starts with the production TLS template and
  // nginx exits, because there is no certificate for localhost.
  webServer: {
    command: 'docker compose up -d --wait',
    cwd: path.resolve(import.meta.dirname, '../..'),
    url: 'http://localhost/nginx-health',
    reuseExistingServer: true,
    timeout: 300_000,
  },
})
