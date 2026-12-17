import js from '@eslint/js'
import globals from 'globals'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

export default [
  { ignores: ['dist/**', 'coverage/**', 'node_modules/**'] },

  js.configs.recommended,
  react.configs.flat.recommended,
  // React 17+ JSX transform — components do not need React in scope.
  react.configs.flat['jsx-runtime'],

  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    settings: { react: { version: 'detect' } },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      // The two long-standing hook rules, which catch real bugs: hooks called
      // conditionally, and effects reading stale values because a dependency
      // was omitted.
      //
      // The plugin's own presets additionally enable the React Compiler rules
      // (immutability, purity, static-components, set-state-in-effect, ...).
      // Those are a much larger change than "add a linter" and would bury the
      // first run, so they are deliberately left off. Turn them on as their own
      // piece of work.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',

      // Fast Refresh only reliably updates a module that exports components.
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],

      // This project does not use the prop-types package, so the rule cannot
      // catch anything — it just demands runtime validators be written for
      // every prop (79 errors on adoption). Prop type safety is worth having,
      // but the way to get it here is TypeScript, which is its own decision.
      'react/prop-types': 'off',

      // Allow deliberately unused bindings when named with a leading underscore
      // — the codebase already uses `_` for ignored values.
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },

  // Vitest runs with `globals: true` (see vite.config.js), so describe/it/
  // expect/vi are injected rather than imported.
  {
    files: ['src/test/**/*.{js,jsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.vitest } },
  },

  // Build/config files execute in Node, not the browser.
  {
    files: ['*.config.js'],
    languageOptions: { globals: { ...globals.node } },
  },

  // Playwright specs drive a browser but the test code itself runs in Node —
  // it reads process.env for the app password and base URL.
  {
    files: ['e2e/**/*.js'],
    languageOptions: { globals: { ...globals.node } },
  },
]
