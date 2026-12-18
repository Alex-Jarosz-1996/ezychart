import { useQueryClient } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { sessionQuery, type Session } from '../api'
import { LoginForm } from '../features/auth/LoginForm'

const route = getRouteApi('/login')

export function LoginPage() {
  const { redirect, expired } = route.useSearch()
  const navigate = route.useNavigate()
  const queryClient = useQueryClient()

  const handleLogin = (session: Session) => {
    queryClient.setQueryData(sessionQuery.queryKey, session)
    void navigate(redirect ? { href: redirect } : { to: '/' })
  }

  return <LoginForm onLogin={handleLogin} sessionExpired={expired} />
}
