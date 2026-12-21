/** @jest-environment-options {"url":"https://app.talio.in/dashboard"} */
import { act, fireEvent, render, screen } from '@testing-library/react'
import DesktopUpdateCoordinator from '@/components/ui/DesktopUpdateCoordinator'
import { subscribeToDesktopUpdates } from '@/lib/platform/desktopUpdates'

const originalFetch = global.fetch
const tick = ms => act(async () => { jest.advanceTimersByTime(ms) })
let api, release, notify, info

beforeEach(() => {
  jest.useFakeTimers()
  jest.spyOn(document, 'hasFocus').mockReturnValue(true)
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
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
  delete HTMLDialogElement.prototype.showModal
  delete HTMLDialogElement.prototype.close
  global.fetch = originalFetch
  localStorage.clear()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

test.each(['darwin', 'win32'])('%s hands off once, even with an IPC event, then suppresses a failed install loop', async platform => {
  info.platform = platform
  const page = render(<DesktopUpdateCoordinator />)
  await tick(3000)
  expect(screen.getByRole('dialog')).toHaveTextContent('6.0.37')
  notify({ status: 'available' })
  await tick(14000)
  expect(api.startUpdate).not.toHaveBeenCalled()
  await tick(1000)
  expect(api.startUpdate).toHaveBeenCalledTimes(1)
  expect(api.startUpdate).toHaveBeenCalledWith('6.0.37')
  page.unmount()
  render(<DesktopUpdateCoordinator />)
  await tick(3000)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test.each(['6.0.9', '6.0.8', '6.0.10-beta', 'bad', '../6.0.37', null])('ignores unsafe or old release %s', async version => {
  release.latestVersion = version
  render(<DesktopUpdateCoordinator />)
  await tick(3000)
  expect(screen.queryByRole('dialog')).toBeNull()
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
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('reconnect after a failed request, Later and manual App Info subscription cleanup', async () => {
  global.fetch.mockRejectedValueOnce(new Error('offline'))
  render(<DesktopUpdateCoordinator />)
  await tick(3000)
  const remove = subscribeToDesktopUpdates(api, jest.fn())
  remove()
  expect(api.onUpdateStatus).toHaveBeenCalledTimes(1)
  await act(async () => { fireEvent.online(window) })
  fireEvent.click(screen.getByText('Later'))
  await tick(300000)
  expect(screen.queryByRole('dialog')).toBeNull()
  release.latestVersion = '6.0.38'
  await act(async () => notify({ status: 'available' }))
  expect(screen.getByRole('dialog')).toHaveTextContent('6.0.38')
})

test('meeting, draft and background window postpone automatic updates', async () => {
  const view = render(<><DesktopUpdateCoordinator /><div data-meeting-pip="bubble" /></>)
  await tick(3000)
  view.rerender(<><DesktopUpdateCoordinator /><textarea /></>)
  fireEvent.input(screen.getByRole('textbox'), { target: { value: 'unfinished' } })
  await tick(300000)
  expect(global.fetch).not.toHaveBeenCalled()
  view.rerender(<><DesktopUpdateCoordinator /></>)
  await tick(300000)
  expect(screen.getByRole('dialog')).toBeVisible()
  document.hasFocus.mockReturnValue(false)
  await tick(15000)
  expect(api.startUpdate).not.toHaveBeenCalled()
})

test('a failed handoff can be retried manually', async () => {
  api.startUpdate.mockResolvedValueOnce({ success: false })
  render(<DesktopUpdateCoordinator />)
  await tick(3000)
  await tick(15000)
  await act(async () => { fireEvent.click(screen.getByText('Try again')) })
  expect(api.startUpdate).toHaveBeenCalledTimes(2)
})

test('Linux offers packages without invoking the unsupported installer', async () => {
  info.platform = 'linux'
  render(<DesktopUpdateCoordinator />)
  await tick(3000)
  await tick(15000)
  expect(screen.getAllByRole('link')).toHaveLength(2)
  expect(api.startUpdate).not.toHaveBeenCalled()
})
