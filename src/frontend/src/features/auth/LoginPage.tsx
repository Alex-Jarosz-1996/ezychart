import { useState, type FormEvent } from 'react'
import { login } from '../../api'
import styles from './LoginPage.module.css'

interface Props {
  onLogin: () => void
  sessionExpired?: boolean
}

export function LoginPage({ onLogin, sessionExpired = false }: Props) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!password) return
    setLoading(true)
    setError(null)
    try {
      await login(password)
      onLogin()
    } catch {
      setError('Incorrect password.')
    }
    setLoading(false)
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
            disabled={loading}
            autoFocus
          />
          <button className={styles.button} type="submit" disabled={loading}>
            {loading ? 'Logging in…' : 'Log in'}
          </button>
        </form>
        {sessionExpired && !error && (
          <p className={styles.error}>Your session has expired. Please log in again.</p>
        )}
        {error && <p className={styles.error}>{error}</p>}
      </div>
    </div>
  )
}
