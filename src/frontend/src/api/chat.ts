import { ApiError, post } from './client'
import type { ChatTurn } from './schemas'

const STREAM_FAILED = 'Request failed'
const SSE_DATA_PREFIX = 'data: '
const SSE_DONE = '[DONE]'

interface StreamEvent {
  token?: string
  error?: string
}

function parseEvent(data: string): StreamEvent | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(data)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  return {
    token: 'token' in parsed && typeof parsed.token === 'string' ? parsed.token : undefined,
    error: 'error' in parsed && typeof parsed.error === 'string' ? parsed.error : undefined,
  }
}

export async function* streamChatMessage(message: string, history: ChatTurn[]) {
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
      if (event?.token) yield event.token
    }
  }
}
