import { render, screen, fireEvent } from '@testing-library/react'
import AppInfoPage from '@/app/dashboard/app-info/page'

jest.mock('@/components/ui/fernly', () => ({
  Button: ({ children, onPress }) => <button onClick={onPress}>{children}</button>,
  Spinner: () => null,
}))
jest.mock('@/components/ui/fernly/native', () => ({
  NativeButton: 'button', Heading1: 'h1', Heading2: 'h2', Heading3: 'h3',
}))

const originalFetch = global.fetch
afterEach(() => {
  delete window.electronAPI
  localStorage.clear()
  jest.restoreAllMocks()
  global.fetch = originalFetch
})

function showUpdate(platform, arch, latestVersion = '6.0.35', version = '6.0.34') {
  const info = { version, platform, arch }
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ latestVersion, updatePlatforms: [platform] }) }))
  let notify
  window.electronAPI = {
    getAppInfo: async () => info,
    getPlatform: () => platform,
    getAppVersion: async () => info.version,
    onUpdateStatus: handler => { notify = handler },
    checkForUpdate: async () => notify({ status: 'available', version: latestVersion, latestVersion }),
    startUpdate: jest.fn(),
  }
  render(<AppInfoPage />)
}

test('older Linux clients can choose the correct package without starting unsupported IPC', async () => {
  showUpdate('linux', 'x64')
  const base = 'https://github.com/TechMW26/Talio/releases/download/v6.0.35/Talio-6.0.35-'
  expect((await screen.findByRole('link', { name: 'AppImage' })).href).toBe(base + 'x86_64.AppImage')
  expect(screen.getByRole('link', { name: 'Debian (.deb)' }).href).toBe(base + 'amd64.deb')
  expect(screen.queryByRole('button', { name: /Update to/ })).toBeNull()
  expect(window.electronAPI.startUpdate).not.toHaveBeenCalled()
})

test('Linux on a different architecture never gets an x64 installer', async () => {
  showUpdate('linux', 'arm64')
  expect((await screen.findByRole('link', { name: 'View available builds' })).href).toBe('https://github.com/TechMW26/Talio/releases/latest')
})

test.each(['darwin', 'win32'])('%s still starts the native updater', async platform => {
  showUpdate(platform, 'x64', '6.0.44', '6.0.43')
  fireEvent.click(await screen.findByRole('button', { name: 'Update to v6.0.44' }))
  expect(window.electronAPI.startUpdate).toHaveBeenCalledWith('6.0.44')
})

test.each(['6.0.2', '6.0.41', '6.0.42'])('legacy App Info %s bypasses CMD', async version => {
  const open = jest.spyOn(window, 'open').mockImplementation(() => {})
  showUpdate('win32', 'x64', '6.0.43', version)
  fireEvent.click(await screen.findByRole('button', { name: 'Download Windows installer' }))
  expect(global.fetch).toHaveBeenCalledWith('/api/desktop/min-version', expect.objectContaining({
    headers: { 'x-app-platform': 'win32', 'x-app-version': version },
  }))
  expect(open).toHaveBeenCalledWith('https://github.com/TechMW26/Talio/releases/download/v6.0.43/Talio.Setup.6.0.43.exe', '_blank', 'noopener,noreferrer')
  expect(window.electronAPI.startUpdate).not.toHaveBeenCalled()
})
