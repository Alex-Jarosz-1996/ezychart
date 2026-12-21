import { test as base, expect, type APIRequestContext } from '@playwright/test'
import { PASSWORD, SESSION_COOKIE, sessionCookie } from './helpers'

/**
 * Most tests here reuse the session captured by auth.setup.js. Only the ones
 * genuinely exercising the login form start from a clean slate, because
 * /api/auth/login is rate limited to 5 requests per minute per IP — a suite
 * that logs in on every test spends that budget and then fails on 429s.
 */

// `anonymous` is a request context with no cookies at all, whatever the test's
// storage state: the default `request` fixture may carry the shared session.
const test = base.extend<{ anonymous: APIRequestContext }>({
  anonymous: async ({ playwright, baseURL }, provide) => {
    // newContext inherits the project's `use`, saved session included, unless
    // told otherwise.
    const context = await playwright.request.newContext({
      baseURL,
      ignoreHTTPSErrors: true,
      storageState: { cookies: [], origins: [] },
    })
    await provide(context)
    await context.dispose()
  },
})

// A token past its expiry, in the shape the backend issues. The signature is
// junk, so it is rejected on expiry or signature, whichever is checked first.
const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url')
const EXPIRED_TOKEN = [
  encode({ alg: 'HS256', typ: 'JWT' }),
  encode({ iss: 'ezychart-backend', aud: 'ezychart', exp: 1_000_000_000 }),
  'not-a-signature',
].join('.')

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
    expect(await sessionCookie(page.context())).toBeUndefined()
  })

  // An unset APP_PASSWORD used to compare against "", so an empty password
  // logged in and received a valid 24-hour token.
  test('rejects an empty password', async ({ request }) => {
    const response = await request.post('/api/auth/login', { data: { password: '' } })
    expect(response.status()).toBe(401)
  })
})

test.describe('the session cookie', () => {
  test('is httpOnly, Secure, SameSite=Strict and host-only', async ({ page }) => {
    const cookie = await sessionCookie(page.context())

    expect(cookie).toBeTruthy()
    expect(cookie?.httpOnly).toBe(true)
    expect(cookie?.secure).toBe(true)
    expect(cookie?.sameSite).toBe('Strict')
    expect(cookie?.path).toBe('/')
    expect(cookie?.domain).not.toMatch(/^\./)
  })

  test('is invisible to page scripts, and nothing is kept in localStorage', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()

    expect(await page.evaluate(() => document.cookie)).not.toContain(SESSION_COOKIE)
    expect(await page.evaluate(() => Object.keys(localStorage))).not.toContainEqual(
      expect.stringMatching(/token/i),
    )
  })

  test('survives a reload', async ({ page }) => {
    await page.goto('/')
    await page.reload()

    await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()
  })
})

test.describe('api authentication', () => {
  // The gateway answers cache hits itself. Before auth moved in front of the
  // cache lookup, a warm cache served real data to anonymous callers.
  test('rejects unauthenticated requests', async ({ anonymous }) => {
    const response = await anonymous.get('/api/quote/AAPL')
    expect(response.status()).toBe(401)
  })

  test('rejects unauthenticated requests even when the response is cached', async ({ page, anonymous }) => {
    // Warm the cache as the logged-in browser.
    const warm = await page.request.get('/api/quote/AAPL')
    expect([200, 404, 429, 502]).toContain(warm.status())

    const unauthenticated = await anonymous.get('/api/quote/AAPL')
    expect(unauthenticated.status()).toBe(401)
  })

  test('rejects a forged session cookie', async ({ anonymous }) => {
    const response = await anonymous.get('/api/quote/AAPL', {
      headers: { Cookie: `${SESSION_COOKIE}=not-a-real-token` },
    })
    expect(response.status()).toBe(401)
  })

  test('the backtest service is behind the same gate', async ({ anonymous }) => {
    const response = await anonymous.post('/api/backtest/run', {
      data: { prices: [], strategies: ['sma'] },
    })
    expect(response.status()).toBe(401)
  })

  // What a cross-site form post looks like: the browser attaches the cookie,
  // but the attacker cannot read the CSRF token to send the header.
  test('refuses a write that carries the cookie but no CSRF token', async ({ page }) => {
    const response = await page.request.post('/api/backtest/run', {
      data: { prices: [], strategies: ['sma'] },
    })
    expect(response.status()).toBe(403)
  })
})

test.describe('session lifecycle', () => {
  // An expired token used to surface as a generic inline error, because the
  // frontend matched on the message text rather than the response status.
  test('an expired session returns the user to the login screen', async ({ page, baseURL }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()

    if (!baseURL) throw new Error('playwright.config.ts sets no baseURL')
    await page.context().addCookies([{
      name: SESSION_COOKIE,
      value: EXPIRED_TOKEN,
      // Chromium refuses a __Host- cookie given by url; domain + path is how
      // the browser itself stores this one.
      domain: new URL(baseURL).hostname,
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
    }])

    await page.getByPlaceholder(/ticker symbol/i).first().fill('AAPL')
    await page.getByRole('button', { name: 'Search', exact: true }).first().click()

    await expect(page.getByPlaceholder('Password')).toBeVisible()
    await expect(page.getByText(/session has expired/i)).toBeVisible()
  })

  test('logging out ends the session on the server', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Log out' }).click()

    await expect(page.getByPlaceholder('Password')).toBeVisible()
    await expect.poll(() => sessionCookie(page.context())).toBeUndefined()
    expect((await page.request.get('/api/auth/session')).status()).toBe(401)

    await page.reload()
    await expect(page.getByPlaceholder('Password')).toBeVisible()
  })
})

test.describe('logging in', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('the login form starts a session that the API accepts', async ({ page }) => {
    await page.goto('/')
    await page.getByPlaceholder('Password').fill(PASSWORD)
    await page.getByRole('button', { name: /log in/i }).click()

    await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()
    expect((await page.request.get('/api/auth/session')).status()).toBe(200)
  })
})
