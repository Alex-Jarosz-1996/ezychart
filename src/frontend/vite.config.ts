import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    // The React Compiler memoises components and hooks at build time, so the
    // source has no useMemo, useCallback or memo of its own. Tests run the
    // compiled output too.
    react({ babel: { plugins: ['babel-plugin-react-compiler'] } }),
  ],
  server: {
    host: true,
    port: 5173,
    // Same origin as the app, as nginx gives it in Docker, so the session
    // cookie and SameSite=Strict work in development without CORS.
    proxy: { '/api': 'http://localhost:8080' },
  },
  test: {
    globals: true,
    // Playwright specs live in e2e/ and must not be collected by vitest:
    // its default include pattern matches *.spec.ts anywhere.
    exclude: ['node_modules/**', 'dist/**', 'e2e/**'],
    environment: 'happy-dom',
    setupFiles: './src/test/setup.ts',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      // Without an explicit include, only files a test imports are measured —
      // a component with no test at all simply vanishes from the report and
      // the percentage flatters itself. Listing the sources makes untested
      // files count as 0.
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/test/**',
        'src/**/*.test.{ts,tsx}',
        'src/**/*.d.ts',
        // Bootstrap: three lines of createRoot with nothing to assert.
        'src/main.tsx',
      ],
      // Ratchet, not an aspiration: each sits just under the current figure, so
      // the build fails on a regression without demanding new tests up front.
      // Raise them as the untested areas (App, Backtest/*, Research, api.ts)
      // gain cover.
      thresholds: {
        statements: 80,
        branches: 71,
        functions: 81,
        lines: 87,
      },
    },
  },
})
