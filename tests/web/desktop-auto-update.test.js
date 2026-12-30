/** @jest-environment-options {"url":"https://app.talio.in/dashboard"} */
import { act, fireEvent, render, screen } from '@testing-library/react'
import DesktopUpdateCoordinator from '@/components/ui/DesktopUpdateCoordinator'
import { subscribeToDesktopUpdates } from '@/lib/platform/desktopUpdates'

const mockRouter = { replace: jest.fn(path => history.replaceState(null, '', path)) }
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter, usePathname: () => location.pathname }))

const originalFetch = global.fetch
const tick = ms => act(async () => { await jest.advanceTimersByTimeAsync(ms) })
let api, release, notify, info

beforeEach(() => {
  jest.useFakeTimers()
  history.replaceState(null, '', '/dashboard')
  mockRouter.replace.mockClear()
  localStorage.setItem('user', JSON.stringify({ _id: 'demo', databaseName: 'sample' }))
  localStorage.setItem('token', 'fixture')
  jest.spyOn(document, 'hasFocus').mockReturnValue(true)
  info = { version: '6.0.9', isPackaged: true, platform: 'darwin', arch: 'x64' }
  release = { latestVersion: '6.0.37', updatePlatforms: ['darwin', 'win32', 'linux'] }
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => release }))
  window.electronAPI = api = {
    getAppInfo: jest.fn(async () => info),
    onUpdateStatus: jest.fn(callback => { notify = callback }),
    startUpdate: jest.fn(async () => ({ success: true })),
  }
})

afterEach(() => {
  delete window.electronAPI
  global.fetch = originalFetch
  localStorage.clear()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

test.each([['darwin', '6.0.3'], ['win32', '6.0.43']])('%s starts immediately, ignores old Later choices and avoids restart loops', async (platform, current) => {
  info.platform = platform
  info.version = current
  release.latestVersion = '6.0.44'
  localStorage.setItem('talio:desktop-update:pause', JSON.stringify({version: release.latestVersion, until: Date.now() + 3600000}))
  const page = render(<DesktopUpdateCoordinator />)
  await tick(0)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.startUpdate).toHaveBeenCalledWith('6.0.44')
  await act(async () => notify({ status: 'available' }))
  expect(api.startUpdate).toHaveBeenCalledTimes(1)
  page.unmount()
  render(<DesktopUpdateCoordinator />)
  await tick(0)
  expect(api.startUpdate).toHaveBeenCalledTimes(2)
})

test.each(['6.0.9', '6.0.8', '6.0.10-beta', 'bad', '../6.0.37', null])('ignores unsafe or old release %s', async version => {
  release.latestVersion = version
  render(<DesktopUpdateCoordinator />)
  await tick(3000)
  expect(api.startUpdate).not.toHaveBeenCalled()
})

test('normal tabs never poll; unpackaged apps and incomplete releases never install', async () => {
  delete window.electronAPI
  const tab = render(<DesktopUpdateCoordinator />)
  await tick(3000)
  tab.unmount()
  window.electronAPI = api
  info.isPackaged = false
  render(<DesktopUpdateCoordinator />)
  await tick(3000)
  expect(global.fetch).not.toHaveBeenCalled()
  info.isPackaged = true
  release.updatePlatforms = ['win32']
  await tick(300000)
  expect(api.startUpdate).not.toHaveBeenCalled()
})

test('rechecks on reconnect and retries failed IPC without unlocking the app', async () => {
  global.fetch.mockRejectedValueOnce(new Error('offline'))
  api.startUpdate.mockResolvedValueOnce({ success: false })
  render(<DesktopUpdateCoordinator />)
  await tick(0)
  const remove = subscribeToDesktopUpdates(api, jest.fn())
  remove()
  expect(api.onUpdateStatus).toHaveBeenCalledTimes(1)
  expect(api.startUpdate).not.toHaveBeenCalled()
  await act(async () => fireEvent.online(window))
  expect(api.startUpdate).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('alert')).toBeTruthy()
  await tick(30000)
  expect(api.startUpdate).toHaveBeenCalledTimes(2)
})

test('restoring from tray checks immediately even after a recent successful check', async () => {
  release.latestVersion = info.version
  render(<DesktopUpdateCoordinator />)
  await tick(0)
  expect(api.startUpdate).not.toHaveBeenCalled()
  release.latestVersion = '6.0.40'
  await act(async () => fireEvent(document, new Event('visibilitychange')))
  expect(api.startUpdate).toHaveBeenCalledWith('6.0.40')
})

test('an unresponsive preload cannot strand checks or launch a late duplicate', async () => {
  let finish
  api.getAppInfo.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  render(<DesktopUpdateCoordinator />)
  await tick(12001)
  await act(async () => fireEvent.focus(window))
  expect(api.startUpdate).toHaveBeenCalledTimes(1)
  await act(async () => finish(info))
  expect(global.fetch).toHaveBeenCalledTimes(1)
})

test('active meeting, draft and background window defer without losing work', async () => {
  release.latestVersion = info.version
  const view = render(<><DesktopUpdateCoordinator /><div data-meeting-pip="bubble" /></>)
  await tick(0)
  release.latestVersion = '6.0.40'
  global.fetch.mockClear()
  await tick(300000)
  view.rerender(<><DesktopUpdateCoordinator /><textarea /></>)
  fireEvent.input(screen.getByRole('textbox'), { target: { value: 'unfinished' } })
  await tick(300000)
  expect(global.fetch).not.toHaveBeenCalled()
  view.rerender(<><DesktopUpdateCoordinator /></>)
  document.hasFocus.mockReturnValue(false)
  await tick(300000)
  expect(api.startUpdate).not.toHaveBeenCalled()
  document.hasFocus.mockReturnValue(true)
  await act(async () => fireEvent.focus(window))
  expect(api.startUpdate).toHaveBeenCalledTimes(1)
})

test.each(['linux', 'obsolete', 'missing'])('does not send unsupported handoff: %s', async reason => {
  if (reason === 'linux') info.platform = 'linux'
  if (reason === 'obsolete') info.version = '6.0.2'
  if (reason === 'missing') delete api.startUpdate
  render(<DesktopUpdateCoordinator />)
  await tick(0)
  expect(screen.queryByRole('dialog')).toBeNull()
  if (api.startUpdate) expect(api.startUpdate).not.toHaveBeenCalled()
})

test('saves before handoff and restores a safe route and async scroll position exactly once', async () => {
  history.replaceState(null, '', '/dashboard/projects/sample?tab=tasks&token=secret&redirect=unsafe#details')
  const view = render(<><DesktopUpdateCoordinator /><main className="dashboard-page-canvas" /></>)
  document.querySelector('main.dashboard-page-canvas').scrollTop = 345
  let saved
  api.startUpdate.mockImplementation(async () => {
    saved = localStorage.getItem('talio:desktop-update:attempt')
    return { success: true }
  })
  await tick(0)
  expect(api.startUpdate).toHaveBeenCalledTimes(1)
  expect(saved).toContain('/dashboard/projects/sample?tab=tasks#details')
  expect(saved).not.toMatch(/secret|unsafe|fixture/)
  view.unmount()
  info.version = '6.0.37'
  history.replaceState(null, '', '/dashboard')
  const restart = render(<><DesktopUpdateCoordinator /><main className="dashboard-page-canvas" /></>)
  await tick(0)
  expect(mockRouter.replace).toHaveBeenCalledWith('/dashboard/projects/sample?tab=tasks#details', { scroll: false })
  await tick(100)
  const main = screen.getByRole('main')
  Object.defineProperty(main, 'scrollHeight', { value: 1500 })
  await tick(100)
  expect(main.scrollTop).toBe(345)
  restart.unmount()
  history.replaceState(null, '', '/dashboard')
  render(<DesktopUpdateCoordinator />)
  await tick(0)
  expect(mockRouter.replace).toHaveBeenCalledTimes(1)
})

test('cold launch from the default dashboard remembers the last page before closing', async () => {
  history.replaceState(null, '', '/dashboard/productivity')
  release.latestVersion = info.version
  const old = render(<DesktopUpdateCoordinator />)
  await tick(0)
  fireEvent(window, new Event('pagehide'))
  old.unmount()
  history.replaceState(null, '', '/dashboard')
  release.latestVersion = '6.0.40'
  const launch = render(<DesktopUpdateCoordinator />)
  await tick(0)
  expect(api.startUpdate).toHaveBeenCalledWith('6.0.40')
  launch.unmount()
  info.version = '6.0.40'
  render(<DesktopUpdateCoordinator />)
  await tick(0)
  expect(mockRouter.replace).toHaveBeenCalledWith('/dashboard/productivity', { scroll: false })
})

test.each(['user', 'tenant', 'expired', 'external', 'deep link', 'old binary'])('does not hijack navigation on %s', async scenario => {
  history.replaceState(null, '', '/dashboard/projects')
  const view = render(<DesktopUpdateCoordinator />)
  await tick(0)
  view.unmount()
  history.replaceState(null, '', scenario === 'deep link' ? '/dashboard/chat' : '/dashboard')
  if (scenario !== 'old binary') info.version = release.latestVersion
  if (scenario === 'user') localStorage.setItem('user', JSON.stringify({_id:'another', databaseName:'sample'}))
  if (scenario === 'tenant') localStorage.setItem('user', JSON.stringify({_id:'demo', databaseName:'another'}))
  if (scenario === 'expired') jest.setSystemTime(Date.now() + 86400001)
  if (scenario === 'external') {
    const key = 'talio:desktop-update:attempt'
    const saved = JSON.parse(localStorage.getItem(key))
    saved.page.path = '//example.invalid/'
    localStorage.setItem(key, JSON.stringify(saved))
  }
  render(<DesktopUpdateCoordinator />)
  await tick(0)
  expect(mockRouter.replace).not.toHaveBeenCalled()
})
test.each(['/', '/dashboard', '/login', '/dashboard/app-info'])('blocks %s on 6.0.40 before launch, even without focus', async path => {
  history.replaceState(null, '', path)
  info.version = '6.0.40'
  info.arch = 'arm64'
  release.latestVersion = '6.0.41'
  document.hasFocus.mockReturnValue(false)
  const ready = jest.spyOn(document, 'readyState', 'get').mockReturnValue('loading')
  const workspace = jest.fn(() => <div>Workspace</div>)
  const Workspace = workspace
  render(<DesktopUpdateCoordinator><Workspace /></DesktopUpdateCoordinator>)
  await tick(0)
  expect(workspace).not.toHaveBeenCalled()
  expect(api.startUpdate).not.toHaveBeenCalled()
  ready.mockReturnValue('complete')
  await act(async () => fireEvent.load(window))
  expect(api.startUpdate).toHaveBeenCalledWith('6.0.41')
  await tick(12000)
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(workspace).not.toHaveBeenCalled()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })))
  expect(api.startUpdate).toHaveBeenCalledTimes(2)
  expect(workspace).not.toHaveBeenCalled()
})

test('a verified current desktop can mount, but an unavailable feed cannot unlock it', async () => {
  global.fetch.mockResolvedValueOnce({ ok: false })
  release.latestVersion = info.version
  render(<DesktopUpdateCoordinator>Workspace</DesktopUpdateCoordinator>)
  await tick(0)
  expect(screen.queryByText('Workspace')).toBeNull()
  await act(async () => fireEvent.online(window))
  expect(screen.getByText('Workspace')).toBeTruthy()
  expect(api.startUpdate).not.toHaveBeenCalled()
})

test('low storage cannot bypass the update gate', async () => {
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('quota') })
  render(<DesktopUpdateCoordinator>Workspace</DesktopUpdateCoordinator>)
  await tick(0)
  expect(api.startUpdate).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('Workspace')).toBeNull()
})

test('a native pre-launch install restores the last safe page after the root redirect', async () => {
  history.replaceState(null, '', '/dashboard/projects?tab=tasks')
  info.version = release.latestVersion = '6.0.40'
  const before = render(<DesktopUpdateCoordinator>Workspace</DesktopUpdateCoordinator>)
  await tick(0)
  fireEvent(window, new Event('pagehide'))
  before.unmount()
  expect(localStorage.getItem('talio:desktop-update:attempt')).toBeNull()
  info.updatedFrom = info.version
  info.version = release.latestVersion = '6.0.41'
  history.replaceState(null, '', '/')
  const root = render(<DesktopUpdateCoordinator>Redirect</DesktopUpdateCoordinator>)
  await tick(0)
  expect(mockRouter.replace).not.toHaveBeenCalled()
  root.unmount()
  history.replaceState(null, '', '/dashboard')
  render(<DesktopUpdateCoordinator>Workspace</DesktopUpdateCoordinator>)
  await tick(0)
  expect(mockRouter.replace).toHaveBeenCalledWith('/dashboard/projects?tab=tasks', { scroll: false })
  expect(api.startUpdate).not.toHaveBeenCalled()
})

test('unsupported Linux IPC never unlocks an outdated client or strands it at 0%', async () => {
  info.platform = 'linux'
  render(<DesktopUpdateCoordinator>Workspace</DesktopUpdateCoordinator>)
  await tick(0)
  expect(screen.queryByText('Workspace')).toBeNull()
  expect(screen.getByRole('link', { name: 'AppImage' }).href).toContain('6.0.37-x86_64.AppImage')
  expect(api.startUpdate).not.toHaveBeenCalled()
})

test.each(['6.0.3', '6.0.41', '6.0.42'])('Windows %s never starts the broken batch installer', async current => {
  info.platform = 'win32'
  info.version = current
  release.latestVersion = '6.0.43'
  render(<DesktopUpdateCoordinator>Workspace</DesktopUpdateCoordinator>)
  await tick(0)
  expect(screen.getByRole('link', { name: 'Download Windows installer' }).href)
    .toBe('https://github.com/TechMW26/Talio/releases/download/v6.0.43/Talio.Setup.6.0.43.exe')
  expect(global.fetch).toHaveBeenCalledWith('/api/desktop/min-version', expect.objectContaining({
    headers: { 'x-app-platform': 'win32', 'x-app-version': current },
  }))
  expect(screen.queryByText('Workspace')).toBeNull()
  await act(async () => fireEvent.focus(window))
  expect(api.startUpdate).not.toHaveBeenCalled()
})

test('a failed native Windows install supports recovery without renderer storage', async () => {
  info.platform = 'win32'
  info.version = '6.0.43'
  info.failedUpdateVersion = release.latestVersion = '6.0.44'
  render(<DesktopUpdateCoordinator>Workspace</DesktopUpdateCoordinator>)
  await tick(0)
  expect(screen.getByText('Workspace')).toBeTruthy()
  expect(screen.getByRole('link').href).toMatch(/Talio\.Setup\.6\.0\.44\.exe$/)
  expect(api.startUpdate).not.toHaveBeenCalled()
})

describe('failed install does not loop', () => {
  // An attempt saved by an earlier app process (before this page loaded).
  const earlierAttempt = (current, version, ageMs = 60000) => localStorage.setItem('talio:desktop-update:attempt',
    JSON.stringify({ current, version, started: performance.timeOrigin - ageMs, page: null }))

  test('reopening on the same old version unlocks Talio and shows an IT notice instead of closing again', async () => {
    info.platform = 'win32'
    info.version = '6.0.36'
    earlierAttempt('6.0.36', '6.0.37')
    render(<DesktopUpdateCoordinator><p>workspace</p></DesktopUpdateCoordinator>)
    await tick(0)
    expect(api.startUpdate).not.toHaveBeenCalled()
    expect(screen.getByText('workspace')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Installed v6.0.36')
    expect(screen.getByRole('link').href).toContain('Talio.Setup.6.0.37.exe')
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss update notice' }))
    await tick(5 * 60 * 1000 + 1000)
    expect(screen.queryByRole('status')).toBeNull()
    expect(api.startUpdate).not.toHaveBeenCalled()
  })

  test('Try again starts the update once on request', async () => {
    info.platform = 'darwin'
    info.version = '6.0.36'
    earlierAttempt('6.0.36', '6.0.37')
    render(<DesktopUpdateCoordinator><p>workspace</p></DesktopUpdateCoordinator>)
    await tick(0)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await tick(0)
    expect(api.startUpdate).toHaveBeenCalledWith('6.0.37')
    expect(api.startUpdate).toHaveBeenCalledTimes(1)
  })

  test('the same version is not retried even days later; a newer release updates automatically', async () => {
    info.platform = 'win32'
    info.version = '6.0.43'
    release.latestVersion = '6.0.44'
    earlierAttempt('6.0.43', '6.0.44', 3 * 24 * 60 * 60 * 1000)
    const first = render(<DesktopUpdateCoordinator><p>workspace</p></DesktopUpdateCoordinator>)
    await tick(0)
    expect(api.startUpdate).not.toHaveBeenCalled()
    first.unmount()
    release.latestVersion = '6.0.45'
    render(<DesktopUpdateCoordinator><p>workspace</p></DesktopUpdateCoordinator>)
    await tick(0)
    expect(api.startUpdate).toHaveBeenCalledWith('6.0.45')
  })

  test('an attempt from this same page (update just handed off) is not treated as failed', async () => {
    info.platform = 'win32'
    info.version = '6.0.43'
    release.latestVersion = '6.0.44'
    localStorage.setItem('talio:desktop-update:attempt', JSON.stringify({ current: info.version, version: release.latestVersion, started: Date.now(), page: null }))
    render(<DesktopUpdateCoordinator><p>workspace</p></DesktopUpdateCoordinator>)
    await tick(0)
    expect(api.startUpdate).toHaveBeenCalledWith('6.0.44')
    expect(screen.queryByText('workspace')).toBeNull()
  })
})
