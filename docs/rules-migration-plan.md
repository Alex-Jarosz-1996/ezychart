# Rules migration plan

Applies `~/.claude/CLAUDE.md` and `~/.claude/rules/*.md` (backend, frontend, go, python,
react, testing, security) to EzyChart, **including the "new project" migrations**, without
changing what the app does for its user.

Status: Phases 0–8 and the follow-ups after them done on branch `rules-migration`. Before
merging: a CI run (it runs only on pull requests into `main`) and a tool-using chat answer
verified live (see Follow-ups, Not verified).

## Decisions (agreed 2026-12-17)

| # | Decision | Choice |
|---|---|---|
| 1 | Existing staged work | Commit it to `main` first; the migration happens on branch `rules-migration`, one commit per phase |
| 2 | `/api/mcp/*` endpoints | **Remove.** The frontend never calls them, and today they let any logged-in caller run any FMP tool on the server's key |
| 3 | Token lifetime | **Keep 24 h** (same login experience); add `iss`/`aud`/`exp` validation everywhere |
| 4 | Existing tests | Change only what a migration forces (renames, imports, cookie auth). Never weaken an assertion. New tests follow `testing.md` |
| 5 | Order | Backend (1–3), then auth (4), then frontend (5–6), then CI (7), then full verification (8) |

## Commit-hook failure (fixed 2026-12-17)

**Fix applied:** the eslint and vitest hooks now run `scripts/frontend-npm.sh`. If npm isn't
on PATH, the script loads nvm with `--no-use` and selects the version in
`src/frontend/.nvmrc` (24). `--no-use` matters because this machine's nvm (0.33.8) resolves
its `lts/*` default to N/A, which makes a plain `. nvm.sh` fail. When npm is already on PATH,
the script uses it unchanged. Verified: with npm removed from PATH, all nine hooks pass on the
staged files.

The original diagnosis follows.

`pre-commit run` against the staged files:

| Hook | Result |
|---|---|
| gitleaks, ruff, ruff-format, mypy, pytest, go test ×2 | Pass |
| eslint (frontend), vitest (frontend) | **Fail: `npm: command not found` (exit 127)** |

**Cause:** Node comes from nvm (`~/.nvm`, v20.17.0 and v24.24.0, default `lts/*`), and nvm is
loaded only in `~/.bashrc`. Hooks run as `bash -c '…'`, a non-interactive shell, so they
only see Node if the program that ran `git commit` already had it on PATH. A commit from an
IDE, a GUI or this app doesn't. The frontend code itself passes: lint, 154 tests and the
build are green in a `node:20` container.

**Recommended fix:**
1. Make the two npm hooks load nvm when npm isn't already on PATH (a no-op on machines
   that have Node on PATH anyway):
   `bash -c 'command -v npm >/dev/null || . "${NVM_DIR:-$HOME/.nvm}/nvm.sh"; cd src/frontend && npm run lint --silent'`
2. Add `src/frontend/.nvmrc` with `24` so local, CI and Docker agree on one version.

**Related finding:** CI (`node-version: '20'`) and `src/frontend/Dockerfile` (`node:20-alpine`)
use Node 20, which reached end-of-life in April 2026. Move both to Node 24 LTS together with
the `.nvmrc` (done in Phase 7, or now alongside the hook fix if preferred).

**Temporary workaround** (safe today, since the frontend suite was verified separately):
`SKIP=eslint-frontend,vitest-frontend git commit …`

Also: `src/backend/venv/bin/*` entry-point scripts point at the old `backend/` path, so
`venv/bin/pytest` fails even though `venv/bin/python -m pytest` (what the hooks use) works.
Phase 1 replaces the venv with `uv`.

## Baseline (2026-12-17, before any change)

| Service | Result |
|---|---|
| Backend | ruff and mypy clean; 108 tests pass; coverage 82.9% (floor 80%) |
| Frontend | lint clean; 154 tests in 15 files pass; build OK (one 901 KB chunk) |
| Backtest | `go vet` clean; `go test -race` passes |
| Gateway | `go vet` clean; `go test -race` passes |

Every phase must keep these green, with no assertion weakened.

## Phases

### Phase 0: Safety net
- Commit the staged work (after the hook fix), then branch `rules-migration`.
- **Check:** clean tree on the branch; `pre-commit run --all-files` passes.

### Phase 1: Python backend
Migrations: `uv` with a single `pyproject.toml` (absorbs `mypy.ini`, `ruff.toml`,
`requirements*.txt`) plus a committed `uv.lock`; the `app/` package layout with absolute
`app.` imports; `mypy --strict`; ruff `S` rules. Update the Dockerfile, CI and hooks to match.

Fixes:
- Services raise domain errors instead of `HTTPException` (`chart_service`). One handler maps errors to status codes with one error body.
- Translate Finnhub/Massive rate-limit errors by type, not by searching the text for `"429"`.
- Create one shared `httpx.AsyncClient` in the lifespan; `ai_service` currently builds one per request.
- Pass settings in through `Depends`, not read at module import (headers, API keys, clients).
- Add a `response_model` to `/chat`, `/log` and `/health`; move `_LogEntry` to `models/`.
- Put the request id in every log line through a contextvar.
- AI chat: validate model tool calls against an allowlist before running them; parse their arguments into a model.
- Remove `/api/mcp/*` (decision 2); keep `mcp_service.call_tool` for the chat, without mutating its arguments.
- Turn off `/docs` and `/openapi.json` in production.

**Tests:**
- Normal: all 108 existing tests pass.
- Edge: an unknown tool name from the model is refused; the request id appears in handler logs.
- Failure: a provider rate-limit error maps to 429 and a network failure to 503, each with the single error body.
- Verified by: pytest (unit tests with respx for httpx), `mypy --strict`, `docker compose build backend`.

**Done 2026-12-17.** Results:
- 110 tests pass (100 migrated; the 8 `/api/mcp` tests were removed with the endpoints; 10 are new). Coverage went from 82.9% to 91.9%, and the floor is now 90%. ruff and `mypy --strict` are clean.
- The Docker image builds and runs as a non-root user; it is healthy under `docker compose` with the real `.env`.

**Behaviour changes, all deliberate:**
- `/api/mcp/tools` and `/api/mcp/call` are gone (decision 2).
- `/docs`, `/redoc` and `/openapi.json` are off unless `ENABLE_DOCS=true`.
- Chat requests cap completions at 1024 tokens. Tool calls from the model must name `quote` or `marketPerformance` with valid arguments; anything else goes back to the model as an error instead of being run.
- A provider failure the service doesn't recognise is now a 500 (logged), not a blanket 502. Known provider errors keep their old status codes and messages.
- The MCP session is no longer pre-warmed at startup; it opens on the first chat. Startup no longer touches FMP.
- fastmcp went from 3.3.1 to 3.4.10 to fix GHSA-7xgj-8392-5q4r, which `pip-audit` flagged.

**How the tests changed:**
- Route tests now run the real services against fake vendor clients (Finnhub, Massive and FMP tools, plus `respx` for HTTP) instead of patching service functions.
- Every assertion is kept. Two adjust because the real service now sorts the data: the "first row" checks in the EOD and candle tests now read the last row, for the same value.
- Spy assertions such as "service called with `1y`" became outcome assertions: the response's `range`, or the query sent to the provider.
- Rate-limit tests raise Finnhub's typed 429 or urllib3's `MaxRetryError` instead of a generic exception whose text contains "429".

### Phase 2: Backtest service (Go)
Migrations: `cmd/backtest/main.go` plus `internal/{config,routes,middleware,strategy}`;
`log` → `slog`; `golangci-lint` with `gosec`; tests kept beside the code.

Fixes:
- Pass the JWT secret and config in from `main`; no global variables.
- `clientIP` trusts only `X-Real-IP`, which nginx sets, not a client-supplied `X-Forwarded-For`.
- Handle `json.Encode` errors; return wrapped errors.
- Fail fast on a missing `REDIS_URL` in production config.

**Tests:**
- Normal: before the move, capture golden responses for each strategy (and a combination). They must match afterwards byte for byte.
- Edge: every boundary on the parameter ranges.
- Failure: a bad token gives 401 and the rate limit gives 429; a spoofed `X-Forwarded-For` doesn't escape the limit.
- Verified by: `go test -race ./...` and `golangci-lint run`.

**Done (2026-12-17).**
- Layout: `cmd/backtest` (composition root: config, Redis, server, graceful shutdown),
  `internal/config`, `internal/models`, `internal/middleware` (JWT, rate limit, access log,
  JSON errors), `internal/routes`, `internal/services/backtest` (request checks, strategy
  resolution, results; no HTTP) and `internal/services/strategy` (was `strategies`).
- Golden responses were recorded from the old handler before any code moved, and all 11 match
  byte for byte afterwards. A deliberately changed golden file makes the test fail, so it isn't
  passing vacuously.
- Tests: 62 → 68 top-level, none removed. `TestClientIP_XForwardedFor` became
  `TestClientIP_IgnoresXForwardedFor`: the old test asserted the behaviour this phase removes.
- Checks: `go vet`, `go test -race`, golangci-lint v2.16.0 with gosec (0 issues), govulncheck
  (no vulnerabilities), `docker compose build`, and a live run under compose with the real
  `.env`: health 200, no token 401, token without `exp` 401, valid run 200, bad params 400,
  JSON logs with request id, runs as `appuser`, exits 0 on SIGTERM.

Behaviour changes:
- `X-Forwarded-For` is ignored for rate limiting. It's client-controlled, so before this a caller
  could send a new value with every request and never be limited.
- Tokens must be HS256 and carry `exp`. Before, any HMAC algorithm was accepted, and a token
  without `exp` never expired. The backend already issues HS256 tokens with `exp`, so real logins
  are unaffected. `iss`/`aud` come in Phase 4, together with the backend.
- `JWT_SECRET` must be at least 32 characters (the real one is 64; `.env.example` generates 64).
- Access logs: one JSON line per request, carrying the gateway's `X-Request-ID` (or a new one
  from `crypto/rand`). `/health` isn't logged.
- The startup log no longer prints the Redis URL. In compose that URL contains `REDIS_PASSWORD`.
- Go 1.26.9 → 1.26.12. govulncheck reported standard-library vulnerabilities in 1.26.9, one of
  them reachable from this service (GO-2026-6859, a `MaxBytesReader` race that crashes the
  server). CI installs the exact version in `go.mod`, so its govulncheck step fails on `main`
  as well. The Dockerfile pins `golang:1.26.12-alpine`.

Deviation from the plan: `REDIS_URL` still defaults to `localhost:6379`, as before, instead of
being required. The service already fails fast if Redis doesn't answer at startup, and inside a
container `localhost` has no Redis, so a missing `REDIS_URL` in production still stops the
service. Local `go run` keeps working without it.

### Phase 3: Gateway (Go)
Migrations: `cmd/gateway/main.go` plus `internal/{config,routes,middleware,cache,quota,proxy}`
(the `core` package is split up); move `tests/*_test.go` beside the code they test.

Fixes:
- Generate request ids with `crypto/rand`.
- Set `WriteTimeout`, and extend the deadline per request for `/api/chat` with `http.ResponseController`, so streams still work.
- Stop silently dropping Redis errors in quota status; pass the secret in, not as a global.

**Tests:**
- Normal: all existing gateway tests pass after the move.
- Edge: a streamed chat response lasts longer than `WriteTimeout`; a cache hit still requires auth.
- Failure: Redis down still lets requests through (fail open), logged once.
- Verified by: `go test -race ./...` and `golangci-lint run`.

**Done (2026-12-17).**
- Layout: `cmd/gateway` (composition root), `internal/config`, `internal/models` (`RouteRule`,
  `QuotaStatus`), `internal/cache`, `internal/quota` (budgets, atomic reserve and release,
  status), `internal/proxy` (both reverse proxies), `internal/routes` (route table, gateway
  handler, mux), `internal/middleware` (JWT, access log with request ids, write-deadline
  extension) and `internal/httpjson`. The Lua quota scripts and the route table are unchanged.
- Tests: 40 → 51 top-level. Every old test still exists under its own name except
  `TestWriteTimeoutStaysUnsetForSSE`, which asserted the design this phase replaces. Two
  real-server tests take its place and protect what it protected:
  `TestChatStreamOutlastsWriteTimeout` (removing the deadline extension makes it fail, with
  2 of 5 events delivered) and `TestOtherRoutesAreCutAtWriteTimeout`.
- Test setup changes forced by the split, none weakening an assertion: tests seed quota
  counters by writing them into miniredis instead of calling `IncrQuota` 250 times;
  `IncrQuota`/`IncrFrontDoorQuota` moved into a test file because production never called them
  (it only reserves and releases); quota status assertions read struct fields instead of map keys.
- Checks: `go vet`, `go test -race`, golangci-lint v2.16.0 with gosec (0 issues; one G705
  "XSS" false positive suppressed with its reason: cached JSON served as `application/json`),
  govulncheck (no vulnerabilities), `docker compose build`, and a live run of the full stack
  with the real `.env`. Through the gateway: health 200; no token 401; wrong password 401;
  login 200; live quote 200, then `X-Cache: HIT`; quota status 200; backtest 200; chat streams
  SSE ending in `[DONE]`. Through nginx: `/` 200 and `/api/*` without a token 401. The request
  id reached the backend's logs; the gateway runs as `appuser` and exits 0 on SIGTERM.

Behaviour changes:
- `WriteTimeout` is 60s (it was unset). `/api/chat` extends its own deadline to 5 minutes;
  nginx's 60s on that route is an idle timeout, so it doesn't bound a stream that keeps sending.
- Tokens must be HS256 and carry `exp`, as in the backtest service. `JWT_SECRET` must be at
  least 32 characters; `FASTAPI_URL` and `BACKTEST_URL` must be absolute http(s) URLs.
- Request ids come from `crypto/rand`, and every log line written during a request carries
  its `request_id`, including proxy errors, which didn't carry one before.
- `/api/quota/status` returns 503 `{"error":"quota status unavailable"}` when Redis can't be
  read. Before, it reported zero usage. The frontend doesn't call this endpoint. The JSON on
  success is byte-identical to before.
- A failed cache read is logged and treated as a miss (it was silent).
- The startup log no longer prints the Redis URL (it contains `REDIS_PASSWORD`).
- Go 1.26.9 → 1.26.12: govulncheck reported six reachable standard-library vulnerabilities,
  including GO-2026-7052 in `ReverseProxy`, which the gateway is built on.

Found, not changed (pre-existing):
- While Redis is down, each gateway request waits about 5s before succeeding. go-redis retries
  each call with backoff, and a proxied request makes three calls. Requests still fail open as
  designed, just slowly. Tuning `MaxRetries` or the dial timeout is a separate decision.

### Phase 4: Cookie auth across all services
- Login sets a `__Host-` httpOnly, `Secure`, `SameSite=Strict` cookie (24 h, decision 3).
- Add `POST /api/auth/logout` (clears the cookie) and `GET /api/auth/session` (is the user logged in?).
- Add CSRF protection with a double-submit token on every non-GET request.
- The gateway, backtest and backend read the cookie and validate the JWT algorithm, `exp`, `iss` and `aud`.
- Lock out repeated failed logins; log successful and failed logins with the request id.
- The frontend's logger stops reading `localStorage`.

**Tests:**
- Written first; they must fail before the change.
- Every protected endpoint rejects a missing cookie, an expired token, a wrong `aud` and a missing CSRF token.
- Lockout starts after N failures and resets after the window.
- Logout clears the session.
- Playwright `auth.spec.js` covers login, logout and session expiry.

**Done:**
- Backend: login sets the cookie and returns only `{csrf_token}`; `GET /api/auth/session`
  and `POST /api/auth/logout` added. Tokens carry `iss`, `aud`, `iat`, `exp` and `csrf`, and
  all five are required. Bearer headers are no longer accepted anywhere.
- Gateway and backtest: `RequireSession` replaces `RequireJWT`, with the same checks as the
  backend. A write without a matching CSRF header is refused at the gateway, before any
  upstream call or quota reservation.
- Frontend: Vite proxies `/api` in development, so every environment is same-origin and
  `VITE_API_URL` is gone. The token lives in no storage; `api.js` holds only the CSRF token,
  in memory, recovered from `/auth/session` on load. Components no longer take a `token`
  prop. Logout calls the server.
- Tests, written first and seen failing: backend 110 → 144, frontend 154 → 162 (the README
  said 141; its table had left out `api.test.js`), gateway 51 → 53, backtest 68 → 69, e2e
  18 → 23. Mutation checks: each claim check, the algorithm pin and the CSRF check were
  removed one at a time in both Go services, and every removal failed a test. Of 11 such
  mutations to the backend's auth, the first pass missed one (failing open when Redis
  errors); the fail-closed test now covers the wrong password too and catches it.
- Checks: ruff, `mypy --strict`, ESLint, golangci-lint and govulncheck clean; `-race`
  everywhere; full Playwright run green, and the auth groups 5× repeated. Live through
  nginx with the real `.env`: login 200 with the cookie; reads with the cookie 200; no
  cookie or a bearer header 401; writes without CSRF 403 (backtest, log, chat); logout 204
  and the session 401 after it; one failed login puts a counter in Redis with a 15-minute
  TTL, and a success deletes it.

**Deviations:**
- CSRF is not a double-submit cookie. The token is a claim in the signed session, and the
  header must match it. That needs no script-readable cookie and cannot be planted by a
  sibling subdomain; the frontend gets the token from the login and session responses.
- The lockout counts every attempt before the password is checked, atomically (`INCR` and
  `EXPIRE NX` in one transaction), so parallel guesses cannot slip past the limit. It
  fails closed: with Redis down, login answers 503 rather than allowing unlimited guesses.
  The existing slowapi limit of 5 per minute stays as well.
- Lockout is per IP: there is a single shared password, so there is no account to lock.

**Found, not changed:**
- Secure cookies need HTTPS or `localhost`. Dev over a LAN IP on plain HTTP cannot log in;
  production is HTTPS.
- The login-failure log line has the request id but not the client IP.

### Phase 5: TypeScript + React 19
- Strict TypeScript with no `any`; `.jsx`/`.js` → `.tsx`/`.ts`.
- React 18 → 19 with the React Compiler; remove manual `useMemo`/`useCallback`.
- **Check:** `tsc --noEmit`, lint, all 162 tests, build.

**Done:**
- React 18.3 → 19.3; TypeScript 6.0 in strict mode (plus `noUnusedLocals`/`Parameters`,
  `verbatimModuleSyntax`, `erasableSyntaxOnly`) over app, unit tests, e2e and configs, with
  project references and `npm run typecheck` (`tsc -b`). `npm run build` type-checks first.
- No `any` anywhere. Response types for every endpoint live in `api.ts`. Errors are an
  `ApiError` with a status, and callers narrow `unknown` through `isUnauthorized` and
  `errorMessage`. The one unchecked step is `readJSON<T>`, where a response body becomes its
  declared type (Phase 6's Zod schemas replace it).
- React Compiler 1.0 through the Vite React plugin. All 30 components and hooks compile, and
  the build carries the compiler's memo cache. `useMemo`/`useCallback` are gone. Four
  `try/finally` blocks became try/catch followed by the cleanup line, and the chat stream's
  `for await` moved into a helper outside the component: the compiler cannot yet lower either.
- ESLint is type-aware (`typescript-eslint` recommendedTypeChecked) with the React Compiler's
  rules. `exhaustive-deps` is an error. The five findings it raised on the old code are fixed
  (below), not suppressed. Pre-commit runs ESLint on `.ts`/`.tsx` (it matched only `.js`/`.jsx`)
  and gains a `tsc` hook; CI gains `npm run typecheck`.
- Components use named exports. `ErrorBoundary` stays a class: React offers error boundaries
  only to class components.
- Test data comes from `src/test/factories.ts`. Test changes were type-driven only: fixture
  types, `asOf: null` on series, `ApiError` instead of a hand-built error with a status, and
  `rejects.toMatchObject` instead of `.catch((e) => e)` (same properties asserted).
- Tests: frontend 162 → 173, all written before the code they cover. Two race tests fail on
  the old code, and both candle tests in `series.test.ts` fail when the old pricing is put
  back. The rest (a third options test, four App tests, two `series` tests) pin behaviour
  that the refactor touched and pass on both. Coverage 65/61/59/66 → 80/73/77/86; the floor is raised to
  78/70/75/83.
- Checks: `tsc -b`, ESLint, Vitest with coverage, build, `npm audit` clean, Docker images
  rebuilt, full Playwright run green (23/23). Live: candle mode with RSI and MACD draws real
  curves (none contain NaN), and every tab opens with no page errors.

**Fixed along the way (behaviour changes, each with a test):**
- **Stale responses.** StockChart and OptionsChain showed whichever request finished last, so
  a slow 1y chart could replace a newer 1w one. Loading is now derived from a request key, and
  an effect cleanup drops any response that is no longer current.
- **Indicators in candle mode.** RSI, MACD and VMACD read a `price` field that candles lack,
  so all three were NaN and drew nothing. Candles are now priced at their close.

**Restructured, same behaviour (pinned by tests that pass on the old code and the new):**
- OptionsChain reset its strike filter in an effect when the symbol changed; App now keys it
  on the symbol, so it remounts clean.
- App loaded the saved compare list from an effect whose dependencies were incomplete. It now
  starts from the session check (`useEffectEvent`) and from login.

**Deviations:**
- TypeScript 6, not 7: `typescript-eslint` supports `<6.1`.
- Vite stays on 6. The compiler runs as a Babel plugin, so no Vite major is needed; the Vite
  upgrade belongs with Phase 6's router work.
- `happy-dom` 20 → 21 and in-range patch bumps (vite 6.4.6, ws, zod, semver, cross-spawn)
  clear six `npm audit` advisories, two of them critical. They were already present at
  Phase 4 and published since; CI's `npm audit --audit-level=high` would have failed.
- Removed as dead: BacktestChart's band-width offset (Recharts 3's scale has no `bandwidth`,
  so the offset was always 0).

**Found, not changed:**
- `jsdom` is a dev dependency but tests run under happy-dom.
- The production bundle is one 500 kB+ chunk; Phase 6's lazy routes split it.
- Recharts warns about a −1 width when a chart mounts before its container has a size.
  Seen in the live run; not yet checked against the pre-migration build.

### Phase 6: Frontend architecture
- Organise by feature: `features/{quote,compare,chart,options,backtest,research,auth}`, plus `pages/`, `api/`, `components/`, `hooks/`, `utils/` and `constants/`.
- TanStack Router: tab, symbol, chart range and compare list live in the URL.
- TanStack Query: replace `useEffect` fetching; query keys include every parameter.
- React Hook Form + Zod for login and backtest parameters.
- An error boundary per feature; lazy-loaded routes.
- Design tokens replace hard-coded hex colours; stable list keys instead of indexes.
- Accessibility: labels, gains and losses shown with a sign as well as colour, keyboard focus.
- **Tests:**
  - Normal: existing behaviour tests pass, with mechanical updates only.
  - Edge: a deep link such as `/chart/AAPL?range=6m` loads directly; the compare list survives a reload.
  - Failure: each view shows its loading, empty and error states.
  - Verified by: Vitest + MSW for new tests, the Playwright suite, and a build with the bundle split into chunks.

**Done** (four commits, `Phase 6 (1/4)` to `(4/4)`):
- Feature folders: `features/{quote,compare,chart,options,backtest,research,auth}`, one page
  per route in `pages/`, shared UI in `components/`, and `api/` split into a client, Zod
  schemas and one module per endpoint group. Every response is parsed against its schema; a
  malformed body is an `ApiError`, while untyped Finnhub values are tolerated as before.
- TanStack Router (code-based routes, so no codegen): `/ticker/AAPL`,
  `/chart/AAPL?range=6m&mode=…&style=…`, `/options/AAPL?strike=150`, `/backtest/AAPL`,
  `/compare?tickers=AAPL,MSFT`, `/login` and a not-found page. Search params are validated by
  Zod and fall back to their defaults; defaults are kept out of the URL. Each tab reopens its
  own last URL. The compare list lives in the URL, and storage remembers the last list for the
  Compare tab and a bare `/compare`. Every page loads lazily.
- Login is a route. A logged-out deep link goes to `/login?redirect=…` and back afterwards;
  only same-site paths are accepted, so the parameter cannot redirect off-site. The session
  check fails closed.
- TanStack Query for quote, financials, compare, chart, options and the session; the backtest
  run is a mutation. Keys include every parameter. No retries and no refetch on focus, to
  protect API quotas; data is fresh for 60 s. A 401 from any query or mutation ends the
  session in one place (`createApp.ts`).
- React Hook Form with Zod for login and the backtest. The backtest schema mirrors the
  backtest service's limits, so a bad value shows beside its field before any request. Errors
  are each input's accessible description; submit is disabled while pending; a failed login
  keeps the typed password.
- Every route has an error boundary (`defaultErrorComponent`): a crashing view shows an error
  with a retry, and the tabs and the research panel keep working. Caught errors are logged
  with a trimmed stack; the message itself is not shown.
- Design tokens: chart, button, shadow and row-tint colours are CSS variables in
  `styles/global.css`; no hex values remain outside it. The candlestick chart reads tokens'
  computed values, since its canvas cannot resolve `var()`.
- Stable keys for chat messages (a UUID each), backtest markers and trade rows. Losing trades
  on the backtest chart are hollow, so profit and loss do not rely on colour alone; numbers
  already carried a sign. Tabs are links in a labelled `nav` with `aria-current`; toggles use
  `aria-pressed`; every input has a label; several had only a placeholder.
- StockChart (437 lines) split into controls, price chart and indicator panels; BacktestPanel
  into the panel, form, field and strategy table.
- The Markdown renderer loads with the first chat answer: entry chunk 609 kB → 452 kB, under
  Vite's warning, with a chunk per page.
- Tests: frontend 173 → 206, total 497; Playwright 23 → 25 (a deep-linked chart, the compare
  list across a reload). New tests were written first and mock the network with MSW. Existing
  tests changed only where the move forced it: harnesses that hold the URL state, spies on
  the module that defines a call, tabs found as links. Three tests moved to `routing.test.tsx`
  (no fetch without a symbol, for chart and options; a 401 ending the session). Coverage
  82/73/84/90; floor raised to 80/71/81/87.
- Checks: `tsc -b`, ESLint, Vitest (three consecutive green runs while the router landed),
  build, Docker image rebuilt, Playwright 25/25. Live: candlestick chart and a backtest run
  screenshotted in the dark theme.

**Behaviour changes:**
- Any 401, including one from the chart or a backtest run, now ends the session. Before, only
  the quote and options paths did.
- When an options strike filter fails, the error replaces the chain instead of sitting above
  the previous one.
- RSI reference lines and the candlestick tooltip follow the theme. The tooltip was light in
  both themes, and the canvas's axis text was a `var()` string the canvas could not resolve.
- Backtest results use the investment submitted with the run, not whatever is typed later.

**Fixed along the way:**
- The trades table never coloured per-trade profit: `.table td` outranked `.pos`/`.neg`.

**Deviations:**
- Vite stays on 6: code-based routes need no router plugin, so no Vite major is needed.
- Skeleton placeholders keep index keys. They are fixed, never reorder, and have nothing else
  to key on.
- The TradingView attribution link is hidden through the library's `attributionLogo` option
  rather than an injected stylesheet. Same result.

**Found, not changed:**
- The chart library's licence asks for attribution to TradingView when its logo is hidden. The
  app hid it before this phase and still does; this needs a decision.
- An empty, untracked `src/frontend/src/components/Screener/` folder exists. It isn't part of
  this work and was left alone.
- The candlestick chart reads theme colours when it draws, so switching theme mid-view
  updates its axis text on the next load.

### Phase 7: CI and supply chain
- Pin every action to a commit SHA; set least-privilege `permissions:`; Node 20 → 24.
- Add Semgrep `p/owasp-top-ten`, gitleaks, trivy (Dockerfiles), zizmor (workflows), eslint security rules plus `react/no-danger`, `golangci-lint` with `gosec`, and `go test -race`.
- Extend Dependabot to every ecosystem.
- Run the frontend container on a non-root nginx image.
- **Check:** CI green on the branch.

**Done:**
- Every action is pinned to a commit SHA, on its current major. All now run on the
  Node 24 Actions runtime; the v4 actions ran on Node 20, which GitHub retired. Workflow
  tokens are read-only (`contents: read` in CI, none in CD), and checkout does not persist
  credentials. CI's Node version comes from `src/frontend/.nvmrc` (24), and govulncheck is
  pinned to v1.11.0.
- New CI jobs, each run locally first: Semgrep `p/owasp-top-ten`, gitleaks over the whole
  history (63 commits, no leaks), trivy `config`, zizmor. ESLint gains
  `eslint-plugin-security` and `react/no-danger`. golangci-lint already ran gosec and CI
  already ran `go test -race`, so those needed no change. ruff `S` and pip-audit were in
  place from Phase 1.
- Dependabot covers npm, uv (was pip), both Go modules, the four Dockerfiles, the compose
  file and GitHub Actions. Each waits until a release is a week old (`cooldown`). uv has the
  same week (`exclude-newer = "7 days"`). The lock records the span, not a date, so
  `--locked` stays valid as time passes.
- Base images pinned by digest: node 24.24.0, nginx-unprivileged 1.30.6, Alpine 3.25.1
  (was 3.19, past end of life), python 3.12.16, golang 1.26.12, uv 0.13.15, redis 7.4.12.
- The frontend runs non-root on `nginx-unprivileged`, at 8080/8443 inside the container;
  compose maps 80 and 443 to them. All four services now run non-root. To read the TLS key,
  the container joins a host group through `group_add: ${TLS_GID:-101}`. Unset, that is its
  own group and changes nothing. The README gives the one-time host step and a certbot
  deploy hook. Proven locally with a certbot-style owner-only key: nginx exits until the
  key is group-readable, then serves HTTPS with every process as uid 101.
- Healthchecks moved from compose into each Dockerfile, so they ship with the image
  (trivy DS-0026). Redis keeps its compose healthcheck because it uses the upstream image.
- Checks: every scanner clean (zizmor: one finding ignored with a reason, below). golangci-lint
  and govulncheck clean on both Go services. Backend 144 tests, mypy clean. Frontend lint
  clean, `npm audit` clean. Images rebuilt, all containers healthy and non-root,
  Playwright 25/25. The production nginx config was run against a test certificate.

**Fixed (scanner findings):**
- CD deployed any successful CI run whose `head_branch` was `main`. A fork's pull request
  from a branch named `main` matches that too. CD now also requires a push event from this
  repository. zizmor still flags the `workflow_run` trigger itself; that finding is ignored
  inline, citing the guard.
- CD wrote the commit SHA into the remote script through `${{ }}`. It now passes it as an
  environment variable. ssh-action gained an optional `fingerprint`
  (`DEPLOY_HOST_FINGERPRINT` secret); while it is unset, the host key is not checked,
  as before. `script_stop` was removed upstream; the script's own `set -Eeuo pipefail`
  does its job.
- nginx forwarded the client's `Host` header upstream, and the HTTP→HTTPS redirect used it,
  so a forged header steered the redirect. The redirect now targets `${DOMAIN}` (checked:
  `Host: evil.example` redirects to the configured domain). Nothing upstream read `Host`, so
  nginx no longer sets it.

**Behaviour changes:**
- **Production needs the one-time TLS host step before this deploys** (README,
  "Production deployment"). Without it the frontend container exits.
- The certbot hook also reloads nginx after a renewal. Before, a renewed certificate was
  picked up only on the next restart.
- The uv cooldown relocked five transitive packages to the releases before their 15 December
  versions (pyyaml, sse-starlette 4 → 3, uncalled-for, urllib3, virtualenv). pip-audit finds
  no known vulnerabilities in them, and the 144 tests pass.

**Deviations:**
- `security/detect-object-injection` is off. It flags every `obj[key]` without seeing types,
  64 warnings here, all on keys TypeScript limits to a union or a number.
- Go runtime images stay on Alpine, not distroless or scratch: their healthchecks probe with
  Alpine's `wget`.
- Scanners run from pinned container images or `uvx`, not their marketplace actions, which
  keeps third-party action code out of CI.
- **Not yet verified:** "CI green on the branch" needs the branch pushed; every job's
  command was run locally instead.

**Found, not changed:**
- npm reports esbuild's install script as not covered by `allowScripts`. This predates
  Phase 7, and builds work without the script.
- The pre-commit hooks for gitleaks and ruff are pinned by tag, which can move, rather than
  by commit.

### Phase 8: Full verification
- Run the whole Playwright suite against `docker compose up` with the real `.env` (uses some API quota).
- Do a manual walkthrough of every tab.
- AI chat is excluded until its retired `OPENROUTER_MODEL` is replaced.

**Done (2026-12-21, at `14dcfd1` plus the fix below):**
- Every CI job's command run locally:
  - all ten pre-commit hooks pass on every file;
  - backend 144 tests, 92.5% coverage;
  - frontend 206 tests in 21 files, coverage 82.0 / 73.0 / 83.6 / 89.6 against the floor
    80 / 71 / 81 / 87, build OK;
  - `npm audit` and pip-audit clean; govulncheck and golangci-lint clean on both Go services;
  - Semgrep, gitleaks, trivy and zizmor clean.
- The stack started from the real `.env`, every container healthy. Playwright 25/25.
- A scripted walkthrough of every tab, driven by clicks the way a user would, with a
  screenshot of each step reviewed by eye:
  - **Ticker:** quote and every metrics group for AAPL. An unknown ticker shows "Failed to
    fetch quote data".
  - **Compare:** AAPL and MSFT side by side.
  - **Chart:** EOD line at 1y, then every indicator together (SMA 20, SMA 50, RSI, MACD,
    VMACD); then candlestick, intraday by the hour, and refresh.
  - **Options:** the AAPL chain, then filtered to the $200 strike.
  - **Backtest:** an SMA crossover for AAPL (10 trades, winners and losers marked
    differently). An out-of-range value is refused next to its field.
  - **Across tabs:** each tab reopens its last URL. The light theme, the 404 page and
    logging out all work.
- No console errors other than the ones listed below as expected.

**Fixed:**
- The 404 page's "Back to EzyChart" link had no colour of its own. The browser default blue
  on the dark background fails WCAG AA contrast. It now uses `--accent`: 7.4:1 on dark and
  4.7:1 on light, measured in the browser. The page is new in Phase 6.

**Expected, not defects:**
- A 401 from `/api/auth/session` before login: that request is how the app checks for a
  session.
- An unknown ticker gives a 502. Finnhub answers 403 for symbols it doesn't know, and the
  backend reports any provider failure as 502, as `main` does.
- On screen, the research button shows an empty box instead of 💬. Headless Chromium has
  no emoji font; the character is unchanged from `main`.

**Found, not changed (all the same on `main`):**
- Chart "1y" shows the latest 365 *trading days*, about 17 months, and likewise for the other
  ranges: the backend slices by row count, not by date.
- Intraday date labels are rotated and clipped at the bottom of the chart (30 px axis height).
- Recharts logs "The width(-1) and height(-1) of chart should be greater than 0" each time a
  chart mounts, before its container is measured. Setting `initialDimension` would silence it.
- Leaving the Chart tab resets the indicators and the search box (range and mode now survive,
  in the URL).

**Not verified:**
- AI chat: excluded until `OPENROUTER_MODEL` names a live model.
- CI on GitHub: no run until a pull request into `main` exists.
- The production TLS setup on the real host. It was proven locally in Phase 7.

**Open decisions for the user:**
- TradingView attribution (Phase 6, Found).
- The optional `DEPLOY_HOST_FINGERPRINT` secret (Phase 7).
- A model for `OPENROUTER_MODEL`.
- Whether to fix any item under "Found, not changed".

### Follow-ups after Phase 8 (2026-12-21)

**Decisions (the user's):**
- Every "Found, not changed" item from Phase 8 is fixed.
- TradingView attribution: "don't care". The logo is shown again, which is what the
  chart library's licence asks for.
- AI chat no longer hard-codes a model. The app finds OpenRouter's free models and falls
  back between them, with no model picker in the UI.

**Done:**
- **Chart ranges count calendar days.** They count back from the newest data point, so 1y is
  a year (251 trading days, live) and 1w is a week (5 trading days).
- **Intraday date labels are no longer clipped.** The axis is taller in intraday mode, where
  the labels are rotated.
- **No Recharts size warning.** Each chart starts at a 1×1 size until it is measured, and the
  console is clean live.
- **Indicators are in the URL** (`?indicators=sma20,rsi`) and survive leaving the tab. The
  Ticker, Chart and Options search boxes show the current symbol.
- **Research panel:** the open/close button covered **Send** while the panel was open (the
  same on `main`). It now rises above the input row.
- **Free models.** `FreeModelCatalog` reads OpenRouter's public model list every six hours,
  or five minutes after a failed read, keeping the last good list.
  - It keeps the `:free` models that support every parameter the chat sends (`tools`,
    `max_tokens`) and aren't marked for removal. It skips `~` aliases, which duplicate
    another entry.
  - Ranking is by context length, then newest. Each request sends the top three as
    OpenRouter's `models` fallback list, which is OpenRouter's limit (checked live:
    a fourth entry is a 400).
  - The optional `OPENROUTER_MODEL` pin goes first, unless the catalogue shows it has been
    retired. The configured pin had been retired, which is what broke chat originally.
  - The panel names the model that answered.
- Checks:
  - backend 159 tests, 93% coverage, ruff and mypy clean;
  - frontend 214 tests, 87% coverage, lint and typecheck clean;
  - coverage floors raised to 92% (backend) and 85 / 76 / 87 / 91 (frontend);
  - live: ranges, labels, indicators across tabs, search boxes, the logo, and a clean console.
  - Live chat: one question answered and labelled with its model
    (`prime-intellect/intellect-4:free`).

**Found while verifying:**
- **Free-model quota.** An OpenRouter account that has never bought credits gets 50
  free-model requests a day; $10 of credits once raises that to 1,000. Today's testing used
  the 50 up.
- **Models that only call tools.** `scaledown/toolcall:free` can only return tool calls,
  never an answer. Requiring `max_tokens`, which such models lack, keeps them out.
- **Repeated tool calls.** Each tool-using question made five rounds of tool calls before
  the final answer: six requests in all. Both tools return correct data when called directly,
  so the repetition comes from the model. It couldn't be investigated further once the quota
  ran out.
- **Gateway cache.** The gateway caches EOD chart responses for 24 hours. For up to a day
  after the deploy, cached ranges keep the old row count.

**Not verified:**
- A tool-using question (a quote, today's gainers) answered end to end by a free model. The
  daily quota ran out first. Rerun once it resets, or after buying credits.

