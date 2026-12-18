import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { useState } from 'react'
import { makeBacktestResponse, makeCandle } from '../../test/factories'
import { renderWithClient } from '../../test/renderApp'
import { server } from '../../test/server'
import { BacktestPanel } from './BacktestPanel'

// The form's limits mirror the backtest service's, so a bad value is caught
// beside its field instead of after a round trip.

function Panel() {
  const [symbol, setSymbol] = useState<string>('AAPL')
  return <BacktestPanel symbol={symbol} onSymbolChange={setSymbol} />
}

function recordRuns() {
  const runs: unknown[] = []
  server.use(
    http.get('/api/chart/eod-candle/:symbol', () =>
      HttpResponse.json({ symbol: 'AAPL', range: '2y', data: [makeCandle()] })),
    http.post('/api/backtest/run', async ({ request }) => {
      runs.push(await request.json())
      return HttpResponse.json(makeBacktestResponse())
    }),
  )
  return runs
}

async function setField(label: RegExp, value: string) {
  const user = userEvent.setup()
  const field = screen.getByLabelText(label)
  await user.clear(field)
  if (value) await user.type(field, value)
}

const run = () => userEvent.setup().click(screen.getByRole('button', { name: /run backtest/i }))

it('shows the allowed range beside a period outside it, and runs nothing', async () => {
  const runs = recordRuns()
  renderWithClient(<Panel />)

  await setField(/short/i, '0')
  await run()

  expect(await screen.findByLabelText(/short/i)).toHaveAccessibleDescription('Short must be between 1 and 200')
  expect(screen.getByLabelText(/short/i)).toHaveAttribute('aria-invalid', 'true')
  expect(runs).toEqual([])
})

it('requires the short period to be below the long one', async () => {
  const runs = recordRuns()
  renderWithClient(<Panel />)

  await setField(/short/i, '60')
  await run()

  await waitFor(() => expect(screen.getByLabelText(/short/i)).toHaveAccessibleDescription('Short must be less than Long'))
  expect(runs).toEqual([])
})

it('requires the RSI oversold level to be below overbought', async () => {
  const runs = recordRuns()
  const user = userEvent.setup()
  renderWithClient(<Panel />)

  await user.click(screen.getByRole('checkbox', { name: /rsi/i }))
  await setField(/oversold/i, '50')
  await setField(/overbought/i, '50')
  await run()

  await waitFor(() => expect(screen.getByLabelText(/oversold/i)).toHaveAccessibleDescription('Oversold must be less than Overbought'))
  expect(runs).toEqual([])
})

it('asks for a number when a field is left empty', async () => {
  recordRuns()
  renderWithClient(<Panel />)

  await setField(/long/i, '')
  await run()

  await waitFor(() => expect(screen.getByLabelText(/long/i)).toHaveAccessibleDescription('Long must be a number'))
})

it('requires an initial investment of at least $1', async () => {
  const runs = recordRuns()
  renderWithClient(<Panel />)

  await setField(/amount/i, '0')
  await run()

  await waitFor(() => expect(screen.getByLabelText(/amount/i)).toHaveAccessibleDescription('Amount must be at least $1'))
  expect(runs).toEqual([])
})

it('ignores the settings of a strategy that is not selected', async () => {
  const runs = recordRuns()
  const user = userEvent.setup()
  renderWithClient(<Panel />)

  await user.click(screen.getByRole('checkbox', { name: /rsi/i }))
  await setField(/period/i, '1')
  await user.click(screen.getByRole('checkbox', { name: /rsi/i }))
  await run()

  await waitFor(() => expect(runs).toHaveLength(1))
  expect(runs[0]).toMatchObject({ strategies: ['sma'] })
})
