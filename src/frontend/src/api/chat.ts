import { z } from 'zod'
import { ApiError, post } from './client'
import type { ChatTurn } from './schemas'

const STREAM_FAILED = 'Request failed'
const SSE_DATA_PREFIX = 'data: '
const SSE_DONE = '[DONE]'

// Part of the reply: some text, or the name of the model writing it.
export interface ChatUpdate {
  token?: string
  model?: string
}

const streamEventSchema = z.object({
  token: z.string().optional(),
  model: z.string().optional(),
  error: z.string().optional(),
})

function parseEvent(data: string) {
  try {
    return streamEventSchema.safeParse(JSON.parse(data)).data ?? null
  } catch {
    return null
  }
}

export async function* streamChatMessage(message: string, history: ChatTurn[]): AsyncGenerator<ChatUpdate> {
  const res = await post('/chat', { message, history })
  if (!res.body) throw new ApiError(STREAM_FAILED, res.status)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.startsWith(SSE_DATA_PREFIX)) continue
      const data = line.slice(SSE_DATA_PREFIX.length).trim()
      if (data === SSE_DONE) return
      const event = parseEvent(data)
      if (event?.error) throw new Error(event.error)
      if (event?.token) yield { token: event.token }
      if (event?.model) yield { model: event.model }
    }
  }
}
