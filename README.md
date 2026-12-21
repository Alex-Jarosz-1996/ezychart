# EzyChart

A self-hosted stock research dashboard. Search any ticker to get a live quote, financial metrics, price charts with technical indicators, an options chain, side-by-side comparisons, and strategy backtesting — all behind a single password-protected login.

**Request flow:**
```
Browser → Nginx :80 → Go Gateway :8080 → FastAPI :8000 → Finnhub / FMP / StockData / Massive
                            ↕
                          Redis
```

- **Go gateway** — sits between the browser and the backend; enforces per-API rate quotas, caches GET responses in Redis, and proxies backtest requests directly to the Go backtest service
- **FastAPI backend** — handles auth, aggregates data from external APIs, and serves the AI chat endpoint
- **Go backtest service** — stateless strategy runner; receives price data from the frontend, runs SMA / RSI / MACD / VMACD strategies, and returns trade-level results
- **React frontend** — React 19 and strict TypeScript, built with the React Compiler, served by Nginx; no backend ports are exposed to the host. TanStack Router keeps each view in the URL, TanStack Query fetches and caches, and forms use React Hook Form with Zod

---

## Features

Every view has its own URL, so it can be bookmarked, shared or reloaded:
`/ticker/AAPL`, `/chart/AAPL?range=6m&style=candlestick`, `/options/AAPL?strike=150`,
`/backtest/AAPL` and `/compare?tickers=AAPL,MSFT`. Each tab reopens where it was last left.
A logged-out visit to any of them goes through the login page and back. If a view fails,
it shows an error in its place and the other tabs keep working.

### Ticker tab

Fetches a live quote and a full set of financial metrics for any symbol. Shows current price, day range, previous close, and groups of fundamental data: valuation, returns, margins, liquidity ratios, debt, equity, enterprise value, and cash flow. Reported financials (balance sheet, income statement, cash flow statement) are shown below.

```
Search: AAPL

Current   $189.50   ▲ +2.1%
High      $191.00
Low       $187.30
Open      $188.00
Prev Close $185.00

Valuation
  P/E (TTM)     28.4  (as of 2024-09-28)
  Market Cap    $2.95T
  EPS           $6.57 (as of 2024-09-28)
  52-week high  $199.62
  52-week low   $164.08

Margins
  Gross margin  45.96%
  Net margin    26.44%
  Op. margin    31.51%
```

### Chart tab

Interactive price chart for any ticker. Supports EOD (line or candlestick) and intraday (minute or hourly) modes with range selectors from 1 week to max. Technical indicators can be overlaid or shown in sub-panels:

| Indicator | Description |
|-----------|-------------|
| SMA 20 | 20-period simple moving average |
| SMA 50 | 50-period simple moving average |
| RSI | 14-period relative strength index with overbought (70) / oversold (30) bands |
| MACD | 12/26/9 MACD line, signal line, and histogram |
| VMACD | Volume-weighted MACD |

### Options tab

Displays the full options chain for a symbol, split into calls and puts. An optional strike price filter narrows results. Contract tickers are decoded to a human-readable format:

```
O:AAPL260513C00200000  →  AAPL May 13 2026 $200 Call
```

### Compare tab

Add up to 10 tickers and view their financial metrics side by side in a sortable table. Data is loaded in parallel; individual ticker errors don't block the rest. The list lives in the URL; the last one is also remembered in `localStorage`, so the Compare tab reopens it.

### Backtest tab

Load 2 years of EOD candlestick data for any symbol, choose one or more strategies (SMA crossover, RSI mean-reversion, MACD, VMACD), configure their parameters and an initial investment amount, then run the backtest. Results show per-strategy P&L, a trades table, and a comparison against buy-and-hold for the same period.

```
Symbol: TSLA   Initial: $10,000

Strategy  Return    Trades  vs Buy-and-Hold
SMA       +34.2%    12      +8.1 pp
RSI       +19.7%    31      -6.4 pp
Buy & Hold +26.1%   —       —
```

### AI Research (chat panel)

A floating chat panel answered by OpenRouter's free models. Maintains a per-session conversation history (up to 20 messages). Useful for interpreting metrics, understanding financials, or asking general research questions. Streamed token-by-token over SSE, with the model that answered named under each reply.

No model is hard-coded. Every six hours the backend reads OpenRouter's public model list and keeps the free (`:free`) models that support everything the chat sends (tool calls and `max_tokens`) and aren't scheduled for removal, ranked by context length and then by release date. Each chat sends the top three as a fallback list, so a model that is rate-limited or retired is skipped. `OPENROUTER_MODEL` optionally pins one model to go first; a pinned model that has left the catalogue is ignored, with a warning in the log.

Free models are limited per OpenRouter account: 50 requests a day until $10 of credits has ever been bought, then 1,000 a day (free models don't spend the credits). One question can take several requests when the model looks up data.

---

## Prerequisites

### API keys

All keys go in `src/backend/.env`:

```dotenv
# Auth
APP_PASSWORD=choose_a_strong_password
JWT_SECRET=a_long_random_string_keep_it_secret

# Market data
FINNHUB_API_KEY=your_key       # quotes, financials, options
FMP_API_KEY=your_key           # EOD/candlestick charts, MCP tools
STOCKDATA_API_KEY=your_key     # EOD chart fallback
MASSIVE_API_KEY=your_key       # intraday data

# AI chat
OPENROUTER_API_KEY=your_key
OPENROUTER_MODEL=                # optional: a model ID to try first; free models are found automatically

# Redis (set by docker-compose; override for local dev)
REDIS_URL=redis://localhost:6379
REDIS_PASSWORD=choose_a_password

# TLS (Linux/Docker only, needed by the requests library)
REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt
```

`APP_PASSWORD` is the password users enter on the login screen. `JWT_SECRET` signs session tokens — use a long random string and keep it private.

### Tools

| Tool | Version | Required for |
|------|---------|-------------|
| Docker + Compose | any recent | Docker mode |
| Go | 1.26.12+ | local gateway / backtest dev |
| Python | 3.12 | local backend dev |
| [uv](https://docs.astral.sh/uv/) | 0.13+ | local backend dev (dependencies and lockfile) |
| Node.js | 24 (`src/frontend/.nvmrc`; 20.11+ works) | local frontend dev |

---

## Running

### Docker (recommended)

```bash
docker compose up --build
```

Starts five services: `frontend` (Nginx), `gateway`, `backend`, `backtest`, and `redis`. No extra config needed.

| URL | What |
|-----|------|
| `http://localhost` | App |
| `http://localhost/api/quota/status` | Live API quota usage (JSON) |

```bash
# Stop
docker compose down

# Rebuild after code changes
docker compose up --build
```

---

### Production deployment (TLS)

Local runs pick up `docker-compose.override.yml`, which serves plain HTTP on
port 80 and needs no certificates. Production ignores that override and uses the
TLS config in `src/frontend/nginx.conf.template`, which is rendered at container
start with the domain you supply.

1. Set the domain in the root `.env` — it becomes both `server_name` and the
   certificate path, so it must match the name on the certificate:

   ```bash
   DOMAIN=ezychart.example.com
   ```

2. Issue a certificate for that name on the host. The compose file mounts
   `/etc/letsencrypt` read-only into the `frontend` container, and nginx reads
   `/etc/letsencrypt/live/$DOMAIN/{fullchain,privkey}.pem`:

   ```bash
   sudo certbot certonly --standalone -d ezychart.example.com
   ```

3. Let nginx read the key. nginx runs as an unprivileged user, and certbot
   writes the key readable by root only, so give a dedicated group read access
   and put the container in it. **Do this before deploying**: without it nginx
   cannot load the certificate and the frontend container exits.

   ```bash
   sudo groupadd --system ezychart-tls
   getent group ezychart-tls | cut -d: -f3
   ```

   Put that number in the root `.env` as `TLS_GID=<number>`. Then save this as
   `/etc/letsencrypt/renewal-hooks/deploy/ezychart-tls.sh` (certbot runs it after
   each renewal, which writes new root-only keys), with your domain filled in:

   ```sh
   #!/bin/sh
   set -eu
   DOMAIN=ezychart.example.com
   # The parent folders: traverse only, so the group cannot list other domains.
   chgrp ezychart-tls /etc/letsencrypt/live /etc/letsencrypt/archive
   chmod 710 /etc/letsencrypt/live /etc/letsencrypt/archive
   chgrp -R ezychart-tls "/etc/letsencrypt/live/$DOMAIN" "/etc/letsencrypt/archive/$DOMAIN"
   chmod -R g+rX "/etc/letsencrypt/live/$DOMAIN" "/etc/letsencrypt/archive/$DOMAIN"
   # Load the renewed certificate; the container name follows the project folder.
   docker exec ezychart-frontend-1 nginx -s reload 2>/dev/null || true
   ```

   Make it executable and run it once now:

   ```bash
   sudo chmod 755 /etc/letsencrypt/renewal-hooks/deploy/ezychart-tls.sh
   sudo /etc/letsencrypt/renewal-hooks/deploy/ezychart-tls.sh
   ```

4. Start without the dev override:

   ```bash
   docker compose -f docker-compose.yml up --build -d
   ```

Port 80 redirects to HTTPS. If `DOMAIN` is unset it falls back to `localhost`,
and nginx will fail to start with a certificate-not-found error — that is the
expected signal you missed step 1.

---

### Local development (without Docker)

Run Redis first, then start each service in its own terminal.

#### Redis

```bash
# macOS
brew install redis && brew services start redis

# Linux
sudo apt install redis-server && sudo systemctl start redis
```

Redis listens on `localhost:6379` by default.

#### Backend

```bash
cd src/backend
uv sync
uv run uvicorn --factory app.main:create_app --reload --port 8000
```

Interactive API docs are off by default. Set `ENABLE_DOCS=true` in `src/backend/.env`
to serve them at `http://localhost:8000/docs` locally; leave it unset in production.

```bash
# Kill a stale process
fuser -k 8000/tcp
```

#### Go gateway

```bash
cd src/gateway
JWT_SECRET=<same_value_as_backend_env> FASTAPI_URL=http://localhost:8000 REDIS_URL=localhost:6379 go run ./cmd/gateway
```

Listens on `:8080` and logs JSON to stdout, each line tagged with the request id
it forwards upstream in `X-Request-ID`. The backend must be running first. The
gateway exits at startup if Redis doesn't answer, if `JWT_SECRET` is shorter than
32 characters, or if `FASTAPI_URL` or `BACKTEST_URL` isn't an absolute http(s) URL.

```bash
# Kill a stale process
fuser -k 8080/tcp
```

#### Go backtest service

```bash
cd src/backtest
JWT_SECRET=<same_value_as_backend_env> REDIS_URL=localhost:6379 go run ./cmd/backtest
```

Listens on `:8090` (set `PORT` to change it) and logs JSON to stdout. Redis is
required — per-IP rate limiting is stored there so the budget survives restarts
and is shared across replicas. The service exits at startup if it cannot connect,
or if `JWT_SECRET` is shorter than 32 characters.

#### Frontend

```bash
cd src/frontend
npm install
```

```bash
npm run dev
```

App: `http://localhost:5173`. Vite proxies `/api` to the gateway on `:8080`, so the
app and the API share an origin as they do behind nginx, and the session cookie
needs no CORS setup. No frontend `.env` is needed.

> The backend (`:8000`), gateway (`:8080`), and backtest service (`:8090`) must all be running for full functionality.

---

## Testing

497 tests across five suites. Everything below is also run by the pre-commit
hooks and by CI, so a green local run means a green pipeline.

| Suite | Tests | Needs a running stack? |
|-------|-------|------------------------|
| Backend (pytest) | 144 | No — external services are faked at the provider boundary |
| Frontend (Vitest) | 206 | No — the network is mocked with [MSW](https://mswjs.io) |
| Go gateway | 53 | No — in-memory [miniredis](https://github.com/alicebob/miniredis) |
| Go backtest service | 69 | No — in-memory miniredis |
| End-to-end (Playwright) | 25 | **Yes** — the full Docker stack |

Run everything except the end-to-end suite:

```bash
cd src/backend  && uv run pytest
cd src/frontend && npm run lint && npm run typecheck && npm test
cd src/gateway  && go test -race ./...
cd src/backtest && go test -race ./...
```

### Coverage gates

Both application suites fail if coverage drops below its current floor, so the
number can only go up. The thresholds are ratchets, not targets — raise them as
coverage improves.

| Suite | Current | Floor | Configured in |
|-------|---------|-------|---------------|
| Backend | 93% | 92% | `src/backend/pyproject.toml` |
| Frontend | 87% | 85 / 76 / 87 / 91 (stmt/branch/func/line) | `src/frontend/vite.config.ts` |

Coverage runs on every invocation of `pytest` and `npm test`, so local runs
report the same figure CI does. Test files are excluded from the measurement and
the frontend counts *all* sources — a component with no test at all is scored as
zero rather than omitted.

### Security checks in CI

Alongside the suites, CI fails the build on any finding from:

| Check | Covers |
|-------|--------|
| Semgrep `p/owasp-top-ten` | Code, Dockerfiles and config in every language here |
| gitleaks | Secrets anywhere in the git history (the pre-commit hook stops new ones) |
| trivy `config` | Dockerfile and compose misconfigurations |
| zizmor | Workflow weaknesses: unpinned actions, template injection, token scopes |
| golangci-lint with gosec, govulncheck | Go code and its dependencies |
| ruff `S`, pip-audit | Python code and the locked production dependencies |
| ESLint security rules, `react/no-danger`, `npm audit` | Frontend code and dependencies |

Actions are pinned to commit SHAs and base images to digests, and every workflow
token is read-only. Dependabot proposes updates for all of them, plus npm, uv and
Go modules, once a release is a week old; uv applies the same week-long cooldown
when it resolves (`exclude-newer` in `pyproject.toml`). Every container runs as a
non-root user.

### Backend (Python / pytest)

144 tests — no real API calls. Routes run through the real services; only the
providers are faked (fake Finnhub, Massive and FMP-tool clients, `respx` for
HTTP, and `fakeredis` for the login lockout).

```bash
cd src/backend
uv run pytest                 # with coverage and the gate
uv run pytest -q --no-cov     # faster, no coverage
```

| File | Tests | What it covers |
|------|-------|---------------|
| `integration/test_auth.py` | 40 | Session cookie attributes and claims, CSRF on writes, bearer and forged/expired/wrong-`aud`/`iss`/algorithm tokens rejected, session and logout, lockout (per IP, window, reset on success, fails closed without Redis), login logging |
| `unit/test_chart_service.py` | 24 | Normalisation, range slicing, provider errors |
| `unit/test_finnhub_service.py` | 13 | Metric building and rate-limit retry |
| `unit/test_ai_service.py` | 7 | Tool allowlist, argument validation, token cap |
| `integration/test_chart_route.py` | 16 | EOD, candlestick, intraday endpoints — shape, range, auth |
| `integration/test_log.py` | 11 | `/api/log` — context bounds, reserved-name safety, log-field forgery |
| `integration/test_financials.py` | 9 | `GET /api/financials/{symbol}` — shape, groups, 404, 502, 429, auth |
| `integration/test_options.py` | 8 | Options chain — shape, empty response, 429, auth |
| `integration/test_quote.py` | 7 | `GET /api/quote/{symbol}` — happy path, 404, 502, 429, auth |
| `integration/test_ai_route.py` | 6 | SSE chat stream — tokens, error event, history, auth |
| `integration/test_app.py` | 3 | Docs off by default; request id echoed and in every log line |

### Frontend (Vitest)

206 tests — no backend connection required. New tests mock the network with MSW (`src/test/handlers.ts`); tests sit beside the code they cover.

```bash
cd src/frontend
npm run lint        # ESLint with type-aware rules and the React Compiler's checks
npm run typecheck   # tsc in strict mode, app and test sources alike
npm test            # single run, with coverage and the gate
npm run test:watch  # watch mode, no coverage
```

| File | Tests | What it covers |
|------|-------|---------------|
| `routing.test.tsx` | 21 | Login and back to a deep link, session expiry, logout; every view's state in the URL (range, strike, compare list), bad search values falling back, tabs remembering their view, the not-found page, a crashing view contained and retried |
| `indicators.test.ts` | 20 | `calcSMA`, `calcRSI`, `calcMACD`, `calcVMACD` — null propagation, rolling averages, histogram invariant |
| `MetricsGroup.test.tsx` | 16 | Dollar / percent / percent_decimal formatting, series `asOf` date, null filtering |
| `CompareTable.test.tsx` | 15 | Formatting, loading/error states, remove button, sort |
| `BacktestPanel.test.tsx` | 15 | Symbol load, strategy selection and parameters, run lifecycle, error handling |
| `TradesTable.test.tsx` | 13 | Compounded totals, formatting, empty strategies, CSV export |
| `ReportedFinancials.test.tsx` | 13 | Section titles, B/M suffixes, empty sections skipped |
| `StockChart.test.tsx` | 10 | Mode and range toggles, loading/error/empty states, a stale response never replaces a newer one |
| `chartUtils.test.ts` | 9 | `niceScale` — tick ordering, range coverage, flat/zero/non-finite inputs |
| `OptionsChain.test.tsx` | 7 | Calls/puts display, strike filter, loading/error states, stale responses ignored |
| `BacktestChart.test.tsx` | 7 | Renders per strategy, signal traversal, empty and partial results |
| `SearchBar.test.tsx` | 5 | Labelled field, uppercases and trims input, blank guard, custom placeholder |
| `QuoteCard.test.tsx` | 4 | Symbol display, `$` prefix + two decimals, null fields show `—` |
| `api.test.ts` | 18 | Request shapes, the in-memory CSRF token on writes, session check and logout, error messages, SSE parsing |
| `LoginForm.test.tsx` | 6 | Password field, wrong password shown on the field with the input kept, empty password not sent, successful login, nothing kept in `localStorage` |
| `BacktestForm.test.tsx` | 6 | Parameter limits matching the backtest service, ordered pairs (short < long, oversold < overbought), empty fields, unselected strategies ignored |
| `schemas.test.ts` | 5 | Responses checked against Zod schemas: malformed bodies refused, untyped provider values tolerated |
| `logger.test.ts` | 3 | Logs dropped before a session, shipped with the CSRF token during one |
| `CompareSearchBar.test.tsx` | 5 | Labelled field, uppercase on add, disabled at max, blank guard |
| `App.test.tsx` | 4 | Login gate, saved compare list loaded after the session check or a login, options strike reset per symbol |
| `series.test.ts` | 4 | Chart data in date order; candles priced at their close, so indicators work in candle mode |

### Go gateway (Go test)

53 tests — uses an in-memory miniredis server; no real Redis required. Tests sit
beside the code they cover.

```bash
cd src/gateway
go test -race ./...                       # the quota logic is concurrent
go test ./internal/routes -run TestHandleAPI_CacheHit -v   # a single test
golangci-lint run                         # includes gosec; config in .golangci.yml
```

| Package | Tests | What it covers |
|---------|-------|---------------|
| `internal/routes` | 29 | Route auth (including cached responses, and writes without a CSRF header stopped before upstream), session and logout routes public, CORS preflight, proxy passthrough, cache hit/miss, atomic quota reservation and release, behaviour with Redis down, `RuleFor()` route table, request id on proxy error logs |
| `internal/quota` | 9 | Quota counters and windows, release never goes negative, quota status |
| `internal/cache` | 3 | Redis cache get/set/expiry |
| `internal/proxy` | 1 | Both proxies bound the time to response headers |
| `internal/middleware` | 4 | Session cookie checks (HS256 only; `exp`, `iss`, `aud` and `csrf` required; bearer refused; CSRF header on writes), access log and request ids, write-deadline extension |
| `internal/config` | 3 | Defaults and the startup checks |
| `cmd/gateway` | 4 | Server timeouts, slow-header connections, a chat stream outlasting `WriteTimeout` while other routes stay bounded by it |

### Go backtest service (Go test)

68 tests — uses in-memory miniredis for the rate limiter; no real Redis required.
Tests sit beside the code they cover.

```bash
cd src/backtest
go test -race ./...
golangci-lint run      # includes gosec; config in .golangci.yml
```

| Package | Covers |
|---------|--------|
| `internal/routes` | The run endpoint end-to-end, and golden responses: exact bytes for every strategy, two combinations and three errors (`testdata/golden`; regenerate with `go test ./internal/routes -run Golden -update` only when a change is meant to alter output) |
| `internal/services/backtest` | Parameter validation and every range boundary, position intersection, P&L calculation |
| `internal/services/strategy` | The SMA, RSI, MACD and VMACD signal generators |
| `internal/middleware` | Rate limiter (per-IP budget, window expiry, shared across instances, atomic under concurrency, fails open), a spoofed `X-Forwarded-For` can't escape it, session cookie checks (as in the gateway), access log with request id |
| `internal/config` | Defaults and the startup checks |
| `cmd/backtest` | Server timeouts |

### End-to-end (Playwright)

23 tests against the **real Docker stack** — nginx, the Go gateway, FastAPI, the
backtest service and Redis. These cover the wiring between services, which the
unit suites cannot see: a gateway serving cached responses without auth, an
nginx config that fails to start, a session-expiry path that never fires.

```bash
cd src/frontend
npm run e2e        # starts the stack if it is not already up
npm run e2e:ui     # Playwright UI mode, for debugging a failure
npx playwright test e2e/auth.spec.ts   # a single spec
```

First run only, to fetch the browser:

```bash
cd src/frontend && npx playwright install --with-deps chromium
```

The suite authenticates once and reuses the session, because `/api/auth/login`
is rate limited to 5 requests per minute — logging in per test exhausts that
budget and fails on 429s. The password is read from `src/backend/.env`
automatically, so no environment variable is needed locally.

| File | Tests | What it covers |
|------|-------|---------------|
| `auth.setup.ts` | 1 | Logs in once and saves the session for the rest of the suite |
| `auth.spec.ts` | 14 | Login form, cookie attributes and invisibility to scripts, reload, API auth (including warm-cache requests and a forged cookie), CSRF on writes, expired session, logout ending the session on the server |
| `app.spec.ts` | 10 | SPA and asset serving, tab navigation, deep links (including a chart with its range), the compare list across a reload, nginx security headers, ticker lookup, a full backtest run |

Two tests call live Finnhub and FMP. They accept either real data or a clearly
reported upstream error, so a provider outage does not fail the build — but a
silently blank panel still does.

In CI these run only when the repository secrets are configured; without them
the job reports why and skips, rather than failing the build.

---

## API reference

All examples use `http://localhost/api` (Docker). For local dev without Docker use `http://localhost:8080/api`.

### `POST /api/auth/login`

Sets the session: an httpOnly `__Host-ezychart_session` cookie (`Secure`,
`SameSite=Strict`, 24 hours). The body carries the session's CSRF token, which
every request other than `GET`, `HEAD` or `OPTIONS` must send back as
`X-CSRF-Token`, or it gets 403. `Authorization` headers are not accepted.

Five failed logins from one IP within 15 minutes lock that IP out with 429 and
`Retry-After` until the window ends; a successful login resets the count.

```bash
curl -c jar -X POST http://localhost/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"password": "your_password"}'
```

```json
{ "csrf_token": "<token>" }
```

### `GET /api/auth/session`

Returns `{ "csrf_token": ... }` for a valid session cookie, otherwise 401. The
app calls it on load, since scripts cannot read the cookie.

### `POST /api/auth/logout`

Clears the cookie; 204, with or without a session.

### `GET /api/quote/{symbol}`

```bash
curl -b jar http://localhost/api/quote/AAPL
```

```json
{
  "symbol": "AAPL",
  "current": 189.50,
  "high": 191.00,
  "low": 187.30,
  "open": 188.00,
  "prev_close": 185.00
}
```

### `GET /api/financials/{symbol}`

```bash
curl -b jar http://localhost/api/financials/AAPL
```

```json
{
  "symbol": "AAPL",
  "metrics": {
    "valuation": {
      "52WeekHigh": 199.62,
      "peTTM": { "value": 28.4, "asOf": "2024-09-28" },
      "eps":   { "value": 6.57, "asOf": "2024-09-28" }
    },
    "margins": {
      "grossMarginTTM": 45.96,
      "netProfitMarginTTM": 26.44
    }
  },
  "reported": {
    "balanceSheet":      [{ "label": "Total Assets", "value": 364980000000 }],
    "incomeStatement":   [{ "label": "Gross Profit",  "value": 180683000000 }],
    "cashFlowStatement": [{ "label": "Net Income",    "value": 93736000000 }]
  }
}
```

Series fields (e.g. `peTTM`) return `{ "value": ..., "asOf": "YYYY-MM-DD" }`. Plain metric fields return a number.

### `GET /api/chart/eod/{symbol}?rng={range}`

`rng`: `1w` `1m` `3m` `6m` `1y` `2y` `max`

### `GET /api/chart/eod-candle/{symbol}?rng={range}`

Returns OHLCV candle data for the same ranges.

### `GET /api/chart/intraday/{symbol}?interval={interval}`

`interval`: `minute` `hour`

### `GET /api/options/{symbol}?strike_price={price}`

Returns calls and puts. `strike_price` is optional.

### `POST /api/backtest/run`

Accepts a price array, strategy list, and per-strategy parameters. Returns trade-level results and a buy-and-hold benchmark.

### `POST /api/chat`

Streams an AI response as SSE tokens. Accepts `{ message, history }`.

### Error responses

| Status | Meaning |
|--------|---------|
| 401 | Missing, invalid, or expired session |
| 403 | Write without a matching `X-CSRF-Token` |
| 404 | Symbol not found / no data available |
| 429 | API quota exhausted, or login locked out |
| 502 | Upstream API error |
