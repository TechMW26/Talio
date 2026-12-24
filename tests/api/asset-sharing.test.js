import { EventEmitter } from 'node:events'
import { BrowserWindow, dialog } from 'electron'
import { showAssetSharing } from '../../desktop-app/src/assetSharing'

jest.mock('electron', () => ({ BrowserWindow: jest.fn(), dialog: { showMessageBox: jest.fn() } }), { virtual: true })

let parent, bar, controller, stop, offer
beforeEach(() => {
  jest.clearAllMocks()
  parent = Object.assign(new EventEmitter(), { isDestroyed: () => false })
  bar = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), { setWindowOpenHandler: jest.fn() }),
    isDestroyed: () => false, isVisible: () => true, isAlwaysOnTop: () => true, isMinimized: () => false,
    loadFile: jest.fn(), showInactive: jest.fn(), destroy: jest.fn(),
  })
  BrowserWindow.mockImplementation(() => bar)
  dialog.showMessageBox.mockResolvedValue({ response: 1 })
  controller = new AbortController()
  stop = jest.fn(() => controller.abort())
  offer = () => showAssetSharing({ parent, signal: controller.signal, stop })
})

test('no indicator or session when dismissed or aborted before answering', async () => {
  dialog.showMessageBox.mockResolvedValueOnce({ response: 0 })
  expect(await offer()).toBeNull()
  expect(dialog.showMessageBox).toHaveBeenCalledWith(parent, expect.objectContaining({ cancelId: 0, defaultId: 0 }))
  const pending = offer()
  controller.abort()
  expect(await pending).toBeNull()
  expect(BrowserWindow).not.toHaveBeenCalled()
})

test.each(['hide', 'closed', 'unresponsive', 'render-process-gone', 'parent closed'])('indicator stops on %s', async event => {
  const visible = await offer()
  expect(visible()).toBe(true)
  expect(BrowserWindow).toHaveBeenCalledWith(expect.objectContaining({
    alwaysOnTop: true, minimizable: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  }))
  expect(bar.loadFile).toHaveBeenCalledWith(expect.stringMatching(/assetSharing\.html$/))
  expect(bar.showInactive).toHaveBeenCalled()
  bar.isAlwaysOnTop = () => false
  expect(visible()).toBe(false)
  if (event === 'parent closed') parent.emit('closed')
  else if (event === 'render-process-gone') bar.webContents.emit(event)
  else bar.emit(event)
  expect(stop).toHaveBeenCalled()
  expect(controller.signal.aborted).toBe(true)
})
