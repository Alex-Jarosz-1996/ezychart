import fs from 'node:fs'
import path from 'node:path'

import { expect, type BrowserContext, type Page } from '@playwright/test'

/** The httpOnly cookie the backend sets on login (see app/routes/dependencies.py). */
export const SESSION_COOKIE = '__Host-ezychart_session'

/** The session cookie in a browser context, or undefined. */
export async function sessionCookie(context: BrowserContext) {
  return (await context.cookies()).find((c) => c.name === SESSION_COOKIE)
}

/** Where the shared, already-authenticated session is stored. */
export const AUTH_STATE = path.resolve(import.meta.dirname, '.auth/user.json')

/** The .env the stack itself is configured from. Gitignored, never committed. */
const BACKEND_ENV = path.resolve(import.meta.dirname, '../../backend/.env')

/**
 * The app's shared password.
 *
 * CI supplies it as E2E_PASSWORD from a repository secret. Locally it is read
 * from src/backend/.env, so `npm run e2e` works with no preamble — that file is
 * already the single source of truth for the running stack, and is gitignored.
 * The value is never written into the repository from either path.
 */
function resolvePassword() {
  if (process.env.E2E_PASSWORD) return process.env.E2E_PASSWORD

  try {
    const match = /^APP_PASSWORD=(.*)$/m.exec(fs.readFileSync(BACKEND_ENV, 'utf8'))
    if (match) return match[1].trim()
  } catch {
    // Fall through to the error below with actionable instructions.
  }
  return ''
}

export const PASSWORD = resolvePassword()

if (!PASSWORD) {
  throw new Error(
    'Could not determine the app password.\n' +
      `Expected APP_PASSWORD in ${BACKEND_ENV}, or E2E_PASSWORD in the environment.`,
  )
}

/**
 * Switch to one of the app's top-level tabs, which are links, and wait for its
 * page: pages load lazily, and until one renders the previous one is on screen.
 */
export async function openTab(page: Page, label: string) {
  const tab = page.getByRole('link', { name: label, exact: true })
  await tab.click()
  await expect(tab).toHaveAttribute('aria-current', 'page')
}
