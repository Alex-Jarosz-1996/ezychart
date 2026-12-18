import { Link } from '@tanstack/react-router'
import { EmptyNotice } from '../components/Notice'

export function NotFoundPage() {
  return (
    <EmptyNotice>
      Page not found. <Link to="/">Back to EzyChart</Link>
    </EmptyNotice>
  )
}
