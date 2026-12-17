import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { vi } from 'vitest'
import LoginPage from '../pages/LoginPage.jsx'
import * as api from '../api.js'

beforeEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

test('renders password field and log in button', () => {
  render(<LoginPage onLogin={() => {}} />)
  expect(screen.getByPlaceholderText('Password')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument()
})

test('shows error message on wrong password', async () => {
  vi.spyOn(api, 'login').mockRejectedValue(new Error('Invalid password'))

  render(<LoginPage onLogin={() => {}} />)
  fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'wrong' } })
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

  await waitFor(() => {
    expect(screen.getByText('Incorrect password.')).toBeInTheDocument()
  })
})

test('calls onLogin on correct password', async () => {
  vi.spyOn(api, 'login').mockResolvedValue({ csrf_token: 'c1' })
  const onLogin = vi.fn()

  render(<LoginPage onLogin={onLogin} />)
  fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'correct' } })
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

  await waitFor(() => {
    expect(onLogin).toHaveBeenCalled()
  })
})

// The session lives in an httpOnly cookie the server sets; anything kept in
// localStorage is readable by any script on the page.
test('keeps nothing in localStorage on success', async () => {
  vi.spyOn(api, 'login').mockResolvedValue({ csrf_token: 'c1' })
  const onLogin = vi.fn()

  render(<LoginPage onLogin={onLogin} />)
  fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'correct' } })
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

  await waitFor(() => expect(onLogin).toHaveBeenCalled())
  expect(localStorage.length).toBe(0)
})
