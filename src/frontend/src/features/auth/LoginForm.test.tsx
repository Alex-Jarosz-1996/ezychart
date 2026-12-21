import { screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { renderWithClient } from '../../test/renderApp'
import { LoginForm } from './LoginForm'
import * as session from '../../api/session'

beforeEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

test('renders password field and log in button', () => {
  renderWithClient(<LoginForm onLogin={() => {}} />)
  expect(screen.getByPlaceholderText('Password')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument()
})

test('shows error message on wrong password', async () => {
  vi.spyOn(session, 'login').mockRejectedValue(new Error('Invalid password'))

  renderWithClient(<LoginForm onLogin={() => {}} />)
  fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'wrong' } })
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

  await waitFor(() => {
    expect(screen.getByText('Incorrect password.')).toBeInTheDocument()
  })
})

test('calls onLogin on correct password', async () => {
  vi.spyOn(session, 'login').mockResolvedValue({ csrf_token: 'c1' })
  const onLogin = vi.fn()

  renderWithClient(<LoginForm onLogin={onLogin} />)
  fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'correct' } })
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

  await waitFor(() => {
    expect(onLogin).toHaveBeenCalled()
  })
})

// The session lives in an httpOnly cookie the server sets; anything kept in
// localStorage is readable by any script on the page.
test('keeps nothing in localStorage on success', async () => {
  vi.spyOn(session, 'login').mockResolvedValue({ csrf_token: 'c1' })
  const onLogin = vi.fn()

  renderWithClient(<LoginForm onLogin={onLogin} />)
  fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'correct' } })
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

  await waitFor(() => expect(onLogin).toHaveBeenCalled())
  expect(localStorage.length).toBe(0)
})

describe('validation', () => {
  test('asks for the password instead of sending an empty one', async () => {
    const loginSpy = vi.spyOn(session, 'login')
    const user = userEvent.setup()

    renderWithClient(<LoginForm onLogin={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByPlaceholderText('Password')).toHaveAccessibleDescription('Enter the password.')
    expect(loginSpy).not.toHaveBeenCalled()
  })

  test('keeps the typed password and marks the field after a wrong one', async () => {
    vi.spyOn(session, 'login').mockRejectedValue(new Error('Invalid password'))
    const user = userEvent.setup()

    renderWithClient(<LoginForm onLogin={() => {}} />)
    await user.type(screen.getByPlaceholderText('Password'), 'wrong')
    await user.click(screen.getByRole('button', { name: 'Log in' }))

    const field = screen.getByPlaceholderText('Password')
    await waitFor(() => expect(field).toHaveAccessibleDescription('Incorrect password.'))
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveValue('wrong')
  })
})
