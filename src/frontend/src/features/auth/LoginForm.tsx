import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { useId } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { login, type Session } from '../../api'
import styles from './LoginForm.module.css'

// The backend's own limit on the password field.
const MAX_PASSWORD_LENGTH = 256

const loginSchema = z.object({
  password: z.string().min(1, 'Enter the password.').max(MAX_PASSWORD_LENGTH, 'That password is too long.'),
})

type LoginValues = z.infer<typeof loginSchema>

interface Props {
  onLogin: (session: Session) => void
  sessionExpired?: boolean
}

export function LoginForm({ onLogin, sessionExpired = false }: Props) {
  const errorId = useId()
  const { register, handleSubmit, setError, formState: { errors } } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { password: '' },
  })
  const attempt = useMutation({
    mutationFn: ({ password }: LoginValues) => login(password),
    onSuccess: onLogin,
    // The typed password stays in the field, so a typo can be corrected.
    onError: () => setError('password', { message: 'Incorrect password.' }),
  })
  const error = errors.password?.message

  return (
    <div className={styles.backdrop}>
      <div className={styles.card}>
        <img src="/favicon.svg" alt="EzyChart" className={styles.logo} />
        <h1 className={styles.title}>EzyChart</h1>
        <form onSubmit={(e) => void handleSubmit((values) => attempt.mutate(values))(e)} className={styles.form} noValidate>
          <input
            className={styles.input}
            type="password"
            placeholder="Password"
            aria-label="Password"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            disabled={attempt.isPending}
            autoFocus
            {...register('password')}
          />
          <button className={styles.button} type="submit" disabled={attempt.isPending}>
            {attempt.isPending ? 'Logging in…' : 'Log in'}
          </button>
        </form>
        {sessionExpired && !error && (
          <p className={styles.error}>Your session has expired. Please log in again.</p>
        )}
        {error && <p id={errorId} className={styles.error} role="alert">{error}</p>}
      </div>
    </div>
  )
}
