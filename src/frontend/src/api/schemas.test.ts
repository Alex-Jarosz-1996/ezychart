import { http, HttpResponse, type JsonBodyType } from 'msw'
import { server } from '../test/server'
import { fetchFinancials, fetchQuote, getEODChart } from '.'

const QUOTE = { symbol: 'AAPL', current: 190, high: 192, low: 188, open: 189, prev_close: 187 }

const respond = (path: string, body: JsonBodyType) =>
  server.use(http.get(`/api${path}`, () => HttpResponse.json(body)))

describe('responses are checked against their schema', () => {
  it('resolves a well-formed quote', async () => {
    respond('/quote/AAPL', QUOTE)

    await expect(fetchQuote('AAPL')).resolves.toEqual(QUOTE)
  })

  it('rejects a quote missing a field with a clear error', async () => {
    respond('/quote/AAPL', { symbol: 'AAPL', current: 190 })

    await expect(fetchQuote('AAPL')).rejects.toMatchObject({
      message: 'Unexpected response from the server',
      status: 200,
    })
  })

  it('rejects chart points of the wrong type', async () => {
    respond('/chart/eod/AAPL', { symbol: 'AAPL', range: '1y', data: [{ date: '2024-01-01', price: 'high', volume: 1 }] })

    await expect(getEODChart('AAPL', '1y')).rejects.toMatchObject({ message: 'Unexpected response from the server' })
  })

  // Financials pass Finnhub's data through unvalidated, so one odd value must
  // not cost the user the whole view.
  it('keeps financials whose third-party values are odd, showing those as missing', async () => {
    respond('/financials/AAPL', {
      symbol: 'AAPL',
      metrics: { valuation: { peTTM: { value: 28.4, asOf: '2024-09-28' }, beta: 'n/a', pb: null } },
      reported: {
        balanceSheet: [{ label: 'Cash', concept: 'us-gaap_Cash', unit: 'usd', value: 'N/A' }],
        incomeStatement: [],
        cashFlowStatement: [],
      },
    })

    const financials = await fetchFinancials('AAPL')

    expect(financials.metrics.valuation?.beta).toBe('n/a')
    expect(financials.reported.balanceSheet[0]).toMatchObject({ label: 'Cash', value: null })
  })

  it('treats a missing report section as empty', async () => {
    respond('/financials/AAPL', { symbol: 'AAPL', metrics: {}, reported: {} })

    const financials = await fetchFinancials('AAPL')

    expect(financials.reported.cashFlowStatement).toEqual([])
  })
})
