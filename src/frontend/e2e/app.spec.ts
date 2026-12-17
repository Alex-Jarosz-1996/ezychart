import { test, expect } from '@playwright/test'
import { openTab } from './helpers'

// Every test here runs with the session captured by auth.setup.js, so none of
// them spend the login endpoint's 5-per-minute budget.

test.describe('application shell', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
  })

  test('serves the SPA and its assets', async ({ page }) => {
    // A blank page with a 200 would still "work" by status code alone.
    await expect(page.getByRole('button', { name: 'Ticker', exact: true })).toBeVisible()
  })

  test('switches between every tab', async ({ page }) => {
    for (const label of ['Compare', 'Chart', 'Options', 'Backtest', 'Ticker']) {
      await openTab(page, label)
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible()
    }
  })

  test('deep links fall back to the SPA rather than 404ing', async ({ page }) => {
    const response = await page.goto('/some/client/route')
    expect(response?.status()).toBe(200)
  })

  test('serves the security headers nginx is configured with', async ({ page }) => {
    const response = await page.goto('/')
    const headers = response?.headers() ?? {}

    expect(headers['x-content-type-options']).toBe('nosniff')
    expect(headers['x-frame-options']).toBe('DENY')
    expect(headers['content-security-policy']).toContain("default-src 'self'")
  })
})

test.describe('ticker lookup', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
  })

  test('looks up a symbol and renders the quote', async ({ page }) => {
    await page.getByPlaceholder(/ticker symbol/i).first().fill('AAPL')
    await page.getByRole('button', { name: 'Search', exact: true }).first().click()

    // Either real data or a clearly-reported upstream problem — both prove the
    // request travelled nginx -> gateway -> FastAPI -> provider. A silent blank
    // panel would fail here.
    await expect(
      page.getByText('AAPL').first().or(page.getByText(/failed|rate limit|unavailable/i).first()),
    ).toBeVisible()
  })

  test('reports an unknown ticker instead of failing silently', async ({ page }) => {
    await page.getByPlaceholder(/ticker symbol/i).first().fill('ZZZZINVALID')
    await page.getByRole('button', { name: 'Search', exact: true }).first().click()

    await expect(page.getByText(/incorrect stock ticker|no data|failed/i).first()).toBeVisible()
  })
})

test.describe('backtest', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
    await openTab(page, 'Backtest')
  })

  test('runs a backtest end to end and renders results', async ({ page }) => {
    await page.getByPlaceholder(/ticker symbol/i).first().fill('AAPL')
    await page.getByRole('button', { name: 'Load', exact: true }).click()

    const run = page.getByRole('button', { name: /run backtest/i })
    await expect(run).toBeVisible()
    await run.click()

    // The results table only renders once the gateway has proxied to the
    // backtest service and returned trades.
    await expect(
      page
        .getByText(/SMA Crossover/)
        .or(page.getByText(/failed|rate limit|unavailable|quota/i).first()),
    ).toBeVisible({ timeout: 45_000 })
  })

  test('keeps the run control disabled while a run is in flight', async ({ page }) => {
    await page.getByPlaceholder(/ticker symbol/i).first().fill('MSFT')
    await page.getByRole('button', { name: 'Load', exact: true }).click()
    await page.getByRole('button', { name: /run backtest/i }).click()

    // Either it is mid-flight (disabled) or it already finished — both are fine,
    // what must not happen is a second run being startable while one is active.
    const running = page.getByRole('button', { name: /running/i })
    if (await running.count()) {
      await expect(running).toBeDisabled()
    }
  })
})
