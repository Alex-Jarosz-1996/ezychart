import { lazy, Suspense, useState, useRef, useEffect, type FormEvent } from 'react'
import { errorMessage, streamChatMessage, type ChatTurn, type ChatUpdate } from '../../api'
import styles from './ResearchPanel.module.css'

const ChatMarkdown = lazy(() => import('./ChatMarkdown').then((m) => ({ default: m.ChatMarkdown })))

interface Message {
  id: string
  role: 'user' | 'ai'
  content: string
  error?: boolean
  model?: string
}

// Recent turns sent as context; the API accepts at most 20.
const HISTORY_CONTEXT_MESSAGES = 10

// Only called while an AI placeholder is last, so there is always a last message.
const replaceLast = (messages: Message[], replacement: (last: Message) => Message) =>
  [...messages.slice(0, -1), replacement(messages[messages.length - 1])]

// Outside the component: the React Compiler cannot yet compile for-await.
async function readStream(message: string, history: ChatTurn[], onUpdate: (update: ChatUpdate) => void) {
  for await (const update of streamChatMessage(message, history)) onUpdate(update)
}

const applyUpdate = (message: Message, { token = '', model }: ChatUpdate): Message =>
  ({ ...message, content: message.content + token, model: model ?? message.model })

const STARTERS = [
  "What's Apple's current price and analyst consensus?",
  "What are today's biggest stock gainers?",
  "What's the current price of NVDA?",
]

export function ResearchPanel() {
  const [open, setOpen] = useState(false)
  const [history, setHistory] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (open && bottomRef.current) {
      bottomRef.current.scrollIntoView({ behavior: 'smooth' })
    }
  }, [history, open])

  const send = async (message: string) => {
    const msg = message.trim()
    if (!msg || loading) return
    setInput('')

    const apiHistory = history
      .filter(m => !m.error)
      .map((m): ChatTurn => ({ role: m.role === 'ai' ? 'assistant' : 'user', content: m.content }))
      .slice(-HISTORY_CONTEXT_MESSAGES)

    // Append user message and empty AI placeholder in one update
    setHistory(h => [...h, { id: crypto.randomUUID(), role: 'user', content: msg }, { id: crypto.randomUUID(), role: 'ai', content: '' }])
    setLoading(true)

    try {
      await readStream(msg, apiHistory, (update) =>
        setHistory(h => replaceLast(h, last => applyUpdate(last, update))))
    } catch (e: unknown) {
      const content = `Error: ${errorMessage(e)}`
      setHistory(h => replaceLast(h, (last) => ({ ...last, content, error: true })))
    }
    setLoading(false)
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    void send(input)
  }

  return (
    <>
      <button
        className={`${styles.toggleBtn} ${open ? styles.toggleBtnOpen : ''}`}
        onClick={() => setOpen(o => !o)}
        aria-label="Toggle research panel"
      >
        {open ? '✕' : '💬'}
      </button>

      <div className={`${styles.panel} ${open ? styles.panelOpen : ''}`}>
        <div className={styles.header}>
          <span className={styles.title}>Research</span>
          <button className={styles.clearBtn} onClick={() => setHistory([])} disabled={history.length === 0}>
            Clear
          </button>
        </div>

        <div className={styles.messages}>
          {history.length === 0 && (
            <div className={styles.starters}>
              <p className={styles.startersLabel}>Try asking:</p>
              {STARTERS.map(q => (
                <button key={q} className={styles.starterBtn} onClick={() => void send(q)}>
                  {q}
                </button>
              ))}
            </div>
          )}
          {history.map((msg, i) => {
            const isLastAi = i === history.length - 1 && msg.role === 'ai'
            const showTyping = loading && isLastAi && !msg.content
            return (
              <div key={msg.id} className={msg.role === 'user' ? styles.userMsg : msg.error ? styles.errorMsg : styles.aiMsg}>
                {showTyping
                  ? <span className={styles.typing}>●●●</span>
                  : msg.role === 'ai' && !msg.error
                    ? <Suspense fallback={msg.content}><ChatMarkdown>{msg.content}</ChatMarkdown></Suspense>
                    : msg.content
                }
                {msg.model && !msg.error && <div className={styles.modelNote}>Answered by {msg.model}</div>}
              </div>
            )
          })}
          <div ref={bottomRef} />
        </div>

        <form className={styles.inputRow} onSubmit={handleSubmit}>
          <input
            className={styles.input}
            value={input}
            onChange={e => setInput(e.target.value)}
            placeholder="Ask anything..."
            aria-label="Research question"
            disabled={loading}
            autoComplete="off"
          />
          <button className={styles.sendBtn} type="submit" disabled={loading || !input.trim()}>
            Send
          </button>
        </form>
      </div>
    </>
  )
}
