/** @jest-environment-options {"url":"https://app.talio.in/dashboard"} */
import { act, fireEvent, render, screen } from '@testing-library/react'
import DesktopUpdateCoordinator from '@/components/ui/DesktopUpdateCoordinator'
import { subscribeToDesktopUpdates } from '@/lib/platform/desktopUpdates'

const mockRouter = { replace: jest.fn(path => history.replaceState(null, '', path)) }
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }))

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

test.each(['darwin', 'win32'])('%s starts immediately, ignores old Later choices and avoids restart loops', async platform => {
  info.platform = platform
  info.version = '6.0.3'
  localStorage.setItem('talio:desktop-update:pause', JSON.stringify({version: release.latestVersion, until: Date.now() + 3600000}))
  const page = render(<DesktopUpdateCoordinator />)
  await tick(0)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.startUpdate).toHaveBeenCalledWith('6.0.37')
  await act(async () => notify({ status: 'available' }))
  page.unmount()
  render(<DesktopUpdateCoordinator />)
  await tick(0)
  expect(api.startUpdate).toHaveBeenCalledTimes(1)
  await tick(600000)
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

test('rechecks on reconnect and retries failed IPC without any UI', async () => {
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
  await tick(300000)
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
  const view = render(<><DesktopUpdateCoordinator /><div data-meeting-pip="bubble" /></>)
  await tick(0)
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

test.each(['linux', 'obsolete', 'missing', 'no storage'])('does not send unsupported handoff: %s', async reason => {
  if (reason === 'linux') info.platform = 'linux'
  if (reason === 'obsolete') info.version = '6.0.2'
  if (reason === 'missing') delete api.startUpdate
  if (reason === 'no storage') jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('quota') })
  render(<DesktopUpdateCoordinator />)
  await tick(0)
  expect(screen.queryByRole('dialog')).toBeNull()
  if (api.startUpdate) expect(api.startUpdate).not.toHaveBeenCalled()
})

test('saves before handoff and restores a safe route and async scroll position exactly once', async () => {
  history.replaceState(null, '', '/dashboard/projects/sample?tab=tasks&token=secret&redirect=unsafe#details')
  const view = render(<><DesktopUpdateCoordinator /><main className="dashboard-page-canvas" /></>)
  screen.getByRole('main').scrollTop = 345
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
