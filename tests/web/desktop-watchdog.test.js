import { fireEvent, render, screen } from '@testing-library/react'
import TalioWatchdog from '@/components/ui/TalioWatchdog'

jest.mock('next/navigation', () => ({ usePathname: () => '/dashboard' }))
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
