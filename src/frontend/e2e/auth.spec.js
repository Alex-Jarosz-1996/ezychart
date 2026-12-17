import { test, expect } from '@playwright/test'
import { TOKEN_KEY } from './helpers.js'

/**
 * Most tests here reuse the session captured by auth.setup.js. Only the ones
 * genuinely exercising the login form start from a clean slate, because
 * /api/auth/login is rate limited to 5 requests per minute per IP — a suite
 * that logs in on every test spends that budget and then fails on 429s.
 */

test.describe('login form', () => {
  // A fresh, unauthenticated context.
  test.use({ storageState: { cookies: [], origins: [] } })

  test('shows the login screen before any credentials are given', async ({ page }) => {
    await page.goto('/')

    await expect(page.getByPlaceholder('Password')).toBeVisible()
    await expect(page.getByRole('button', { name: /log in/i })).toBeVisible()
  })

  test('rejects a wrong password without logging in', async ({ page }) => {
    await page.goto('/')
    await page.getByPlaceholder('Password').fill('definitely-not-the-password')
    await page.getByRole('button', { name: /log in/i }).click()

    await expect(page.getByText(/incorrect password/i)).toBeVisible()
    await expect(page.getByPlaceholder('Password')).toBeVisible()
  })

  // An unset APP_PASSWORD used to compare against "", so an empty password
  // logged in and received a valid 24-hour token.
  test('rejects an empty password', async ({ request }) => {
    const response = await request.post('/api/auth/login', { data: { password: '' } })
    expect(response.status()).toBe(401)
  })
})

test.describe('api authentication', () => {
  // The gateway answers cache hits itself. Before auth moved in front of the
  // cache lookup, a warm cache served real data to anonymous callers.
  test('rejects unauthenticated requests', async ({ request }) => {
    const response = await request.get('/api/quote/AAPL')
    expect(response.status()).toBe(401)
  })

  test('rejects unauthenticated requests even when the response is cached', async ({
    page,
    request,
  }) => {
    await page.goto('/')
    const token = await page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY)
    expect(token).toBeTruthy()

    // Warm the cache as an authenticated caller.
    const warm = await request.get('/api/quote/AAPL', {
      headers: { Authorization: `Bearer ${token}` },
    })
    expect([200, 404, 429, 502]).toContain(warm.status())

    // Same URL, no credentials.
    const anonymous = await request.get('/api/quote/AAPL')
    expect(anonymous.status()).toBe(401)
  })

  test('rejects a malformed token', async ({ request }) => {
    const response = await request.get('/api/quote/AAPL', {
      headers: { Authorization: 'Bearer not-a-real-token' },
    })
    expect(response.status()).toBe(401)
  })

  test('the backtest service is behind the same gate', async ({ request }) => {
    const response = await request.post('/api/backtest/run', {
      data: { prices: [], strategies: ['sma'] },
    })
    expect(response.status()).toBe(401)
  })
})

test.describe('session lifecycle', () => {
  // An expired token used to surface as a generic inline error, because the
  // frontend matched on the message text rather than the response status.
  test('an expired session returns the user to the login screen', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()

    const expired =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
      'eyJleHAiOjEwMDAwMDAwMDB9.' +
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, value),
      [TOKEN_KEY, expired],
    )
    await page.reload()

    await page.getByPlaceholder(/ticker symbol/i).first().fill('AAPL')
    await page.getByRole('button', { name: 'Search', exact: true }).first().click()

    await expect(page.getByPlaceholder('Password')).toBeVisible()
  })

  test('logging out clears the stored session', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Log out' }).click()

    await expect(page.getByPlaceholder('Password')).toBeVisible()
    expect(await page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY)).toBeNull()
  })
})
