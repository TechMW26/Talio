import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import TalioWatchdog from '@/components/ui/TalioWatchdog'
import { usePathname } from 'next/navigation'

jest.mock('next/navigation', () => ({ usePathname: jest.fn(() => '/dashboard') }))
jest.mock('@/utils/userHelper', () => ({ getToken: () => 'fictional' }))

describe('Windows dashboard setup', () => {
  const original = global.fetch
  const timeout = AbortSignal.timeout
  let status, recovery, notify, watchdog
  const gate = () => render(<TalioWatchdog><p>Private workspace</p></TalioWatchdog>)
  beforeEach(() => {
    usePathname.mockReturnValue('/dashboard')
    status = { required: true, enforced: true, desktop: true, download: '/setup.exe', ready: false }
    recovery = 'disabled'
    watchdog = 'legacy'
    window.platform = 'win32'
    window.electronAPI = {
      bundledWatchdog: true,
      requestWindowsRecovery: jest.fn(async () => ({ allowed: false })),
      getWindowsRecovery: jest.fn(async () => ({ recovery, watchdog })),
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
    expect(await screen.findByText(/Recovery is off/)).toBeVisible()
    expect(screen.queryByText(/tray|paste|copy|download setup/i)).toBeNull()
    expect(global.fetch.mock.calls.every(([, opts]) => JSON.parse(opts.body).action === 'status')).toBe(true)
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
    const request = window.electronAPI.requestWindowsRecovery = jest.fn(async () => ({ allowed: true }))
    gate()
    const button = await screen.findByText('Enable recovery')
    expect(request).not.toHaveBeenCalled()
    await act(async () => fireEvent.click(button))
    expect(request).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Private workspace')).toBeNull()
    recovery = 'connected'
    watchdog = 'connecting'
    status.paired = true
    status.ready = true
    await act(async () => notify())
    expect(await screen.findByText(/Connecting Watchdog/)).toBeVisible()
    expect(screen.queryByText('Private workspace')).toBeNull()
    watchdog = 'running'
    await act(async () => window.dispatchEvent(new Event('online')))
    expect(await screen.findByText('Private workspace')).toBeVisible()
  })
  test('older installers offer only the app update and never a separate setup or pairing code', async () => {
    window.electronAPI = {}
    render(<TalioWatchdog inline />)
    expect(await screen.findByText('Update Talio for Windows')).toHaveAttribute('href', '/download/windows')
    expect(screen.queryByText(/tray|paste|copy|download setup/i)).toBeNull()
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
