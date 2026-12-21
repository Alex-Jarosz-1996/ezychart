import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/server'
import { ResearchPanel } from './ResearchPanel'

const sse = (...events: object[]) =>
  new HttpResponse(
    [...events.map((e) => `data: ${JSON.stringify(e)}\n\n`), 'data: [DONE]\n\n'].join(''),
    { headers: { 'Content-Type': 'text/event-stream' } },
  )

async function ask(question: string) {
  const user = userEvent.setup()
  render(<ResearchPanel />)
  await user.click(screen.getByRole('button', { name: 'Toggle research panel' }))
  await user.type(screen.getByRole('textbox', { name: 'Research question' }), question)
  await user.click(screen.getByRole('button', { name: 'Send' }))
}

describe('ResearchPanel', () => {
  it('shows the answer and the model that wrote it', async () => {
    server.use(http.post('/api/chat', () => sse({ model: 'some/model:free' }, { token: 'Apple is ' }, { token: 'up.' })))

    await ask('How is Apple doing?')

    expect(await screen.findByText('Apple is up.')).toBeInTheDocument()
    expect(screen.getByText('Answered by some/model:free')).toBeInTheDocument()
  })

  it('shows no model line when the server names none', async () => {
    server.use(http.post('/api/chat', () => sse({ token: 'Hello' })))

    await ask('Hi')

    expect(await screen.findByText('Hello')).toBeInTheDocument()
    expect(screen.queryByText(/answered by/i)).not.toBeInTheDocument()
  })
})
