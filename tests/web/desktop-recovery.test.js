import { act, fireEvent, render, screen } from '@testing-library/react'
import { WindowsRecoveryCheck, WindowsRecoveryNotice } from '@/components/ui/WindowsRecovery'

jest.mock('next/navigation', () => ({ usePathname: () => '/dashboard' }))

afterEach(() => {
  delete window.electronAPI
  delete navigator.serviceWorker
})

test('no automatic warning on browsers or unsupported builds', () => {
  render(<WindowsRecoveryNotice />)
  expect(screen.queryByRole('alert')).toBeNull()
})

test('a missing helper offers a manual check, but declining recovery does not nag', async () => {
  let notify
  window.electronAPI = {
    onWindowsRecovery: fn => { notify = fn },
    getWindowsRecovery: jest.fn().mockResolvedValue({ recovery: 'unavailable' }),
  }
  render(<WindowsRecoveryNotice />)
  fireEvent.click(await screen.findByText('Proceed'))
  expect(await screen.findByText(/Ask IT to repair/)).toBeVisible()
  window.electronAPI.getWindowsRecovery.mockResolvedValue({ recovery: 'disabled' })
  await act(async () => notify())
  expect(screen.queryByRole('alert')).toBeNull()
})

test('interruption notice works before and after mount, without granting permissions', async () => {
  let notify
  const unsubscribe = jest.fn()
  window.electronAPI = {
    onWindowsRecovery: fn => { notify = fn; return unsubscribe },
    getWindowsRecovery: jest.fn().mockResolvedValue({ recovery: 'connected', interruptedAt: 123 }),
  }
  navigator.serviceWorker = { getRegistrations: async () => [
    { active: { scriptURL: location.origin + '/sw.js', state: 'activated' } },
    { active: { scriptURL: location.origin + '/firebase-messaging-sw.js', state: 'activated' } },
  ] }
  const view = render(<WindowsRecoveryNotice />)
  fireEvent.click(await screen.findByText('Proceed'))
  expect(await screen.findByText('Crash recovery: Connected')).toBeVisible()
  expect(screen.getByText('Notification worker: Registered')).toBeVisible()
  fireEvent.click(screen.getByLabelText('Dismiss warning'))
  await act(async () => notify())
  expect(screen.queryByRole('alert')).toBeNull()
  window.electronAPI.getWindowsRecovery.mockResolvedValue({ recovery: 'paused', interruptedAt: 456 })
  await act(async () => notify())
  expect(screen.getByRole('alert')).toBeVisible()
  view.unmount()
  expect(unsubscribe).toHaveBeenCalledTimes(1)
})

test('failed checks can be retried, ignoring the legacy cleanup worker', async () => {
  window.electronAPI = { getWindowsRecovery: jest.fn().mockRejectedValueOnce(Error()).mockResolvedValue({ recovery: 'disabled' }) }
  navigator.serviceWorker = { getRegistrations: async () => [
    { active: { scriptURL: location.origin + '/sw.js', state: 'activated' } },
  ] }
  render(<WindowsRecoveryCheck />)
  fireEvent.click(screen.getByText('Check now'))
  fireEvent.click(await screen.findByText('Retry'))
  expect(await screen.findByText(/Off. Select Enable recovery/)).toBeVisible()
  expect(screen.getByText(/Not registered/)).toBeVisible()
})

test('an older Windows client does not report a missing helper as a failure', async () => {
  window.electronAPI = {}
  render(<WindowsRecoveryCheck />)
  fireEvent.click(screen.getByText('Check now'))
  expect(await screen.findByText(/Update Talio to check recovery/)).toBeVisible()
})
