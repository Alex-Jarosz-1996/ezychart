import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

// Loaded on demand: the Markdown renderer is the bulk of the chat's code.
export function ChatMarkdown({ children }: { children: string }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]}>{children}</ReactMarkdown>
}
