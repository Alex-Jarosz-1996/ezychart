import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { login, type Session } from '../../api'
import styles from './LoginForm.module.css'

interface Props {
  onLogin: (session: Session) => void
  sessionExpired?: boolean
}

export function LoginForm({ onLogin, sessionExpired = false }: Props) {
  const [password, setPassword] = useState('')
  const attempt = useMutation({ mutationFn: login, onSuccess: onLogin })

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (password) attempt.mutate(password)
  }

  return (
    <div className={styles.backdrop}>
      <div className={styles.card}>
        <img src="/favicon.svg" alt="EzyChart" className={styles.logo} />
        <h1 className={styles.title}>EzyChart</h1>
        <form onSubmit={handleSubmit} className={styles.form}>
          <input
            className={styles.input}
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={attempt.isPending}
            autoFocus
          />
          <button className={styles.button} type="submit" disabled={attempt.isPending}>
            {attempt.isPending ? 'Logging in…' : 'Log in'}
          </button>
        </form>
        {sessionExpired && !attempt.isError && (
          <p className={styles.error}>Your session has expired. Please log in again.</p>
        )}
        {attempt.isError && <p className={styles.error}>Incorrect password.</p>}
      </div>
    </div>
  )
}
