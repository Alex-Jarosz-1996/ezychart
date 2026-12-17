import { test as setup, expect } from '@playwright/test'
import { PASSWORD, AUTH_STATE, TOKEN_KEY } from './helpers.js'

/**
 * Logs in once and saves the session for every other test to reuse.
 *
 * Logging in per test trips the app's own defence: /api/auth/login is limited
 * to 5 requests per minute per IP, so a suite that authenticates fourteen times
 * in ninety seconds starts collecting 429s and fails for reasons that have
 * nothing to do with the code under test.
 *
 * This also serves as the happy-path login assertion — if it fails, nothing
 * else runs.
 */
setup('authenticate', async ({ page }) => {
  await page.goto('/')

  await page.getByPlaceholder('Password').fill(PASSWORD)
  await page.getByRole('button', { name: /log in/i }).click()

  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()
  await expect(page.getByPlaceholder('Password')).toBeHidden()

  // A token the app will actually send on subsequent requests.
  const token = await page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY)
  expect(token).toBeTruthy()

  await page.context().storageState({ path: AUTH_STATE })
})
