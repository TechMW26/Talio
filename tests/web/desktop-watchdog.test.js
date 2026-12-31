import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import TalioWatchdog from '@/components/ui/TalioWatchdog'
import { usePathname } from 'next/navigation'

jest.mock('next/navigation', () => ({ usePathname: jest.fn(() => '/dashboard') }))
jest.mock('@/utils/userHelper', () => ({ getToken: () => 'fictional' }))

test('Windows setup offers download, a one-time code and ready state without displaying the code', async () => {
  const original = global.fetch
  const timeout = AbortSignal.timeout
  window.platform = 'win32'
  window.electronAPI = {}
  AbortSignal.timeout = jest.fn()
  const clipboard = navigator.clipboard
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: jest.fn() } })
  const status = { required: true, enforced: true, desktop: true, download: '/setup.exe' }
  const reply = data => ({ ok: true, json: async () => data })
  global.fetch = jest.fn().mockResolvedValueOnce(reply(status))
    .mockResolvedValueOnce(reply({ ...status, code: 'test-secret' }))
    .mockResolvedValueOnce(reply({ ...status, ready: true }))
  try {
    render(<TalioWatchdog inline />)
    expect(await screen.findByText('Download setup')).toHaveAttribute('href', '/setup.exe')
    fireEvent.click(screen.getByText('Copy setup code'))
    expect(await screen.findByText(/Code copied/)).toBeVisible()
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('test-secret')
    expect(screen.queryByText(/test-secret/)).toBeNull()
    fireEvent.click(screen.getByText('Check again'))
    expect(await screen.findByText('Connected')).toBeVisible()
    expect(screen.queryByText('Download setup')).toBeNull()
  } finally {
    global.fetch = original
    AbortSignal.timeout = timeout
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard })
    delete window.electronAPI
    delete window.platform
  }
})

describe('Windows dashboard setup', () => {
  const original = global.fetch
  const timeout = AbortSignal.timeout
  let status, recovery, notify
  const gate = () => render(<TalioWatchdog><p>Private workspace</p></TalioWatchdog>)
  beforeEach(() => {
    usePathname.mockReturnValue('/dashboard')
    status = { required: true, enforced: true, desktop: true, download: '/setup.exe', ready: false }
    recovery = 'disabled'
    window.platform = 'win32'
    window.electronAPI = {
      getWindowsRecovery: jest.fn(async () => ({ recovery })),
      onWindowsRecovery: fn => { notify = fn; return jest.fn() },
    }
    AbortSignal.timeout = jest.fn()
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ...status }) }))
  })
  afterEach(() => {
    global.fetch = original
    AbortSignal.timeout = timeout
    delete window.electronAPI
    delete window.platform
  })
  test.each(['/dashboard', '/dashboard/app-info'])('%s needs both confirmations and cannot be dismissed', async route => {
    usePathname.mockReturnValue(route)
    gate()
    expect(screen.queryByText('Private workspace')).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Enable recovery' }))
    expect(await screen.findByText(/Right-click Talio/)).toBeVisible()
    expect(screen.queryByText('Minimise')).toBeNull()
    expect(fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))).toBe(false)
    status.ready = true
    await act(async () => notify())
    expect(screen.queryByText('Private workspace')).toBeNull()
    recovery = 'connected'
    await act(async () => notify())
    expect(await screen.findByText('Private workspace')).toBeVisible()
    expect(screen.queryByRole('dialog')).toBeNull()
    recovery = 'disabled'
    await act(async () => notify())
    expect(await screen.findByRole('dialog')).toBeVisible()
  })
  test('native permissions are requested explicitly and cannot be granted by the button', async () => {
    const request = window.electronAPI.requestWindowsRecovery = jest.fn(async () => true)
    gate()
    const button = await screen.findByText('Enable recovery')
    expect(request).not.toHaveBeenCalled()
    await act(async () => fireEvent.click(button))
    expect(request).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Private workspace')).toBeNull()
    recovery = 'connected'
    status.paired = true
    await act(async () => notify())
    expect(await screen.findByText(/Waiting for your saved connection/)).toBeVisible()
    expect(screen.queryByText('Private workspace')).toBeNull()
    status.ready = true
    await act(async () => window.dispatchEvent(new Event('online')))
    expect(await screen.findByText('Private workspace')).toBeVisible()
  })
  test('a temporary error keeps setup in place and retries; exempt accounts skip it', async () => {
    global.fetch.mockRejectedValueOnce(new Error('network'))
    gate()
    const retry = await screen.findByText('Retry')
    expect(screen.queryByText('Private workspace')).toBeNull()
    status = { required: false }
    fireEvent.click(retry)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByText('Private workspace')).toBeVisible()
  })
  test.each(['darwin', 'linux', undefined])('%s does not contact Windows setup', async platform => {
    window.platform = platform
    gate()
    expect(await screen.findByText('Private workspace')).toBeVisible()
    expect(global.fetch).not.toHaveBeenCalled()
  })
})
