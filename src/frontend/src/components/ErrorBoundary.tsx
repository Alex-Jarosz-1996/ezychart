import { Component, type ErrorInfo, type ReactNode } from 'react'
import { logRenderError } from '../api/logger'
import { ErrorFallback } from './ErrorFallback'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

// A class because React offers error boundaries to class components only.
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    logRenderError(error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    return <ErrorFallback title="Something went wrong." onRetry={() => this.setState({ error: null })} />
  }
}
