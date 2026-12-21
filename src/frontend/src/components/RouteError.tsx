import type { ErrorComponentProps } from '@tanstack/react-router'
import { ErrorFallback } from './ErrorFallback'

export function RouteError({ reset }: ErrorComponentProps) {
  return <ErrorFallback title="This view failed to load." onRetry={reset} />
}
