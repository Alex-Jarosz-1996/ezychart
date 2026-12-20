import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import security from 'eslint-plugin-security'
import tseslint from 'typescript-eslint'

export default defineConfig(
  { ignores: ['dist/**', 'coverage/**', 'node_modules/**', 'playwright-report/**', 'test-results/**'] },

  js.configs.recommended,
  security.configs.recommended,
  {
    rules: {
      // It flags every obj[key], blind to types. Here strict TypeScript limits each
      // key to a known union or a number, and URL input is parsed by Zod first.
      'security/detect-object-injection': 'off',
    },
  },
  // Type-aware: catches `any` leaking in from untyped values, unhandled
  // promises, and async functions passed where a void callback is expected.
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },

  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      react.configs.flat.recommended,
      // React 17+ JSX transform: components do not need React in scope.
      react.configs.flat['jsx-runtime'],
      // The hook rules plus the React Compiler's: code the compiler cannot
      // safely optimise is an error here rather than a silent bail-out.
      reactHooks.configs.flat['recommended-latest'],
    ],
    settings: { react: { version: 'detect' } },
    plugins: { 'react-refresh': reactRefresh },
    rules: {
      'react-hooks/exhaustive-deps': 'error',

      // Fast Refresh only reliably updates a module that exports components.
      'react-refresh/only-export-components': ['error', { allowConstantExport: true }],

      // TypeScript checks props; runtime prop-types would only repeat it.
      'react/prop-types': 'off',

      // Raw HTML bypasses React's escaping; model output and API text render as text.
      'react/no-danger': 'error',

      // JSX event handlers may be async; React ignores the returned promise.
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      // TanStack Router's redirect() is thrown by design; it is a Response, not an Error.
      '@typescript-eslint/only-throw-error': ['error', {
        allow: [{ from: 'package', package: '@tanstack/router-core', name: 'Redirect' }],
      }],

      // Deliberately unused bindings are named with a leading underscore.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },

  // This file is plain JavaScript outside every tsconfig.
  { files: ['eslint.config.js'], extends: [tseslint.configs.disableTypeChecked] },
)
