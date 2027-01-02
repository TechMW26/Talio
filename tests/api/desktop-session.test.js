const { EventEmitter } = require('node:events')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const vm = require('node:vm')
const { watchParent } = require('../../desktop-app/src/guardian')
const { createDesktopSession } = require('../../desktop-app/src/desktopSession')

const main = fs.readFileSync('desktop-app/src/main.js', 'utf8')
const platforms = ['darwin', 'win32', 'linux']
const output = (monitored = true) => ({ ok: true, json: async () => ({
  monitored, attendanceId: monitored ? 'shift' : undefined, checkedOut: !monitored,
}) })
function setup(platform) {
  const parent = Object.assign(new EventEmitter(), {
    execPath: '/apps/Talio', platform, env: { ELECTRON_RUN_AS_NODE: '1' },
    connected: true, disconnect() { this.emit('disconnect') },
  })
  if (platform === 'linux') parent.env.APPIMAGE = '/apps/Talio.AppImage'
  const spawn = jest.fn(() => Object.assign(new EventEmitter(), { unref: jest.fn() }))
  watchParent(parent, spawn)
  return { parent, spawn }
}

test.each(platforms)('%s: one GUI restart on unexpected disconnect, none on clean shutdown', platform => {
  const { parent, spawn } = setup(platform)
  parent.emit('disconnect')
  parent.emit('disconnect')
  expect(spawn).toHaveBeenCalledTimes(1)
  const [path, args, options] = spawn.mock.calls[0]
  expect(path).toBe(parent.env.APPIMAGE || parent.execPath)
  expect(args).toEqual([])
  expect(options.env.ELECTRON_RUN_AS_NODE).toBeUndefined()
  const clean = setup(platform)
  clean.parent.emit('message', 'stop')
  expect(clean.spawn).not.toHaveBeenCalled()
})

function client(platform, fetch) {
  return createDesktopSession({ baseUrl: 'https://example.test', sessionId: 'local-session', platform, fetch, onStatus: jest.fn() })
}

test.each(platforms)('%s: quit sends a fresh authenticated shift-bound event, without client timestamps', async platform => {
  const fetch = jest.fn(async () => output())
  const session = client(platform, fetch)
  try {
    await session.start('sample')
    await session.start('sample')
    await session.pause('quit')
    expect(fetch.mock.calls.map(([, options]) => JSON.parse(options.body).action)).toEqual(['heartbeat', 'heartbeat', 'quit'])
    const [url, options] = fetch.mock.calls[2]
    expect(url).toBe('https://example.test/api/attendance/desktop-session')
    expect(options.headers.Authorization).toBe('Bearer sample')
    expect(options.redirect).toBe('error')
    expect(JSON.parse(options.body)).toEqual({ platform, action: 'quit', sessionId: 'local-session', attendanceId: 'shift' })
  } finally { session.stop() }
})

test.each(platforms)('%s: only a running, signed-in, hidden or minimized window is revealed', async platform => {
  const revealMainWindow = jest.fn()
  const native = mainFunctions('function revealAfterMobileCheckIn()', 'function revealMainWindow()', {
    isAuthenticated: true, isQuitting: false, confirmingQuit: false, isMaintenanceShutdownActive: () => false,
    mainWindow: { isDestroyed: () => false, isVisible: () => false, isMinimized: () => false },
    revealMainWindow,
  })
  const fetch = jest.fn(async () => ({ ok: true, json: async () => ({
    monitored: true, attendanceId: 's', revealDesktop: true,
  }) }))
  const session = createDesktopSession({ platform, fetch, onStatus: jest.fn(), onReveal: native.revealAfterMobileCheckIn })
  try {
    await session.start('sample')
    expect(revealMainWindow).toHaveBeenCalledTimes(1)
    native.mainWindow.isVisible = () => true
    native.revealAfterMobileCheckIn()
    expect(revealMainWindow).toHaveBeenCalledTimes(1)
    native.mainWindow.isMinimized = () => true
    native.revealAfterMobileCheckIn()
    expect(revealMainWindow).toHaveBeenCalledTimes(2)
    native.isAuthenticated = false
    native.revealAfterMobileCheckIn()
    native.isAuthenticated = true
    native.isMaintenanceShutdownActive = () => true
    native.revealAfterMobileCheckIn()
    native.isMaintenanceShutdownActive = () => false
    await session.pause('quit')
    expect(revealMainWindow).toHaveBeenCalledTimes(2)
  } finally { session.stop() }
})

test('logout cancels a request and a late response cannot take over a new account', async () => {
  let done
  const fetch = jest.fn().mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
    .mockResolvedValue(output(false))
  const session = client('linux', fetch)
  try {
    const pending = session.start('old')
    session.stop()
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
    await session.start('new')
    done(output())
    await pending
    expect(session.status()).toBe('Connected • off shift')
    await session.pause('quit')
    expect(fetch.mock.calls.slice(1).every(([, options]) => options.headers.Authorization === 'Bearer new' &&
      JSON.parse(options.body).action === 'heartbeat')).toBe(true)
  } finally { session.stop() }
})

test.each(['suspend', 'maintenance', 'quit', 'logout'])('%s clears the marker and a pending prompt cannot confirm', async action => {
  const id = randomUUID()
  const key = 'desktopRecoveryId'
  const store = new Map([[key, id]])
  let answer
  const askForceQuit = jest.fn(() => new Promise(resolve => { answer = resolve }))
  const fetch = jest.fn(async () => output()).mockResolvedValueOnce({ ok: true, json: async () => ({
    monitored: true, attendanceId: 'shift', recoveryId: randomUUID(), interruption: { id, count: 2 },
  }) })
  const session = createDesktopSession({ store, fetch, askForceQuit, onStatus: jest.fn() })
  try {
    await session.start('sample')
    expect(JSON.parse(fetch.mock.calls[0][1].body).previousRecoveryId).toBe(id)
    expect(store.get(key)).not.toBe(id)
    expect(askForceQuit).toHaveBeenCalledTimes(1)
    if (action === 'logout') session.stop()
    else await session.pause(action)
    expect(store.has(key)).toBe(false)
    answer(true)
    await new Promise(resolve => setImmediate(resolve))
    expect(fetch.mock.calls.map(([, options]) => JSON.parse(options.body).action)).not.toContain('confirm-force-quit')
  } finally { session.stop() }
})

test('a retry keeps the prior ID until acknowledged; declining or refreshing the token cannot count another exit', async () => {
  const id = randomUUID()
  const store = new Map([['desktopRecoveryId', id]])
  const askForceQuit = jest.fn(async () => false)
  const fetch = jest.fn(async () => ({ ok: true, json: async () => ({
    monitored: true, attendanceId: 'shift', recoveryId: randomUUID(), interruption: { id, count: 0 },
  }) })).mockRejectedValueOnce(new Error('offline'))
  const session = createDesktopSession({ store, fetch, askForceQuit, onStatus: jest.fn() })
  try {
    await session.start('sample')
    await session.pulse()
    await session.pulse()
    await session.start('refreshed')
    const bodies = fetch.mock.calls.map(([, options]) => JSON.parse(options.body))
    expect(bodies.map(body => body.previousRecoveryId)).toEqual([id, id, undefined, undefined])
    expect(bodies.every(body => body.action === 'heartbeat')).toBe(true)
    expect(askForceQuit).toHaveBeenCalledTimes(1)
  } finally { session.stop() }
})

test.each(['same', 'different'])('Windows: %s account replacing a failed startup pulse respects recovery ownership', async account => {
  const marker = randomUUID()
  const store = new Map([['desktopRecoveryId', marker]])
  const fetch = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(output(false))
  const session = createDesktopSession({ platform: 'win32', fetch, store, onStatus: jest.fn() })
  try {
    await session.start('first', 'u')
    await session.start('second', account === 'same' ? 'u' : 'another')
    expect(fetch.mock.calls.map(([, options]) => JSON.parse(options.body).previousRecoveryId))
      .toEqual([marker, account === 'same' ? marker : undefined])
    expect(store.has('desktopRecoveryId')).toBe(false)
  } finally { session.stop() }
})

test('Windows: End Task during a token refresh leaves the last acknowledged restart marker for the next launch', async () => {
  const marker = randomUUID()
  const store = new Map()
  const fetch = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => ({
    monitored: true, attendanceId: 's', recoveryId: marker,
  }) }).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(output(false))
  const options = { platform: 'win32', fetch, store, onStatus: jest.fn() }
  const session = createDesktopSession(options)
  try {
    await session.start('first', 'u')
    await session.start('refreshed', 'u')
    expect(JSON.parse(fetch.mock.calls[1][1].body).previousRecoveryId).toBeUndefined()
    // A terminated process never runs stop(). Only its durable store survives.
    const restarted = createDesktopSession(options)
    try {
      await restarted.start('refreshed', 'u')
      expect(JSON.parse(fetch.mock.calls[2][1].body).previousRecoveryId).toBe(marker)
    } finally { restarted.stop() }
  } finally { session.stop() }
})

test('heartbeats retry on the next minute and stop on suspend or logout', async () => {
  jest.useFakeTimers()
  const fetch = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(output())
  const session = client('win32', fetch)
  try {
    await session.start('sample')
    expect(session.status()).toContain('Disconnected')
    jest.advanceTimersByTime(60000)
    await session.pulse()
    expect(session.status()).toContain('shift active')
    await session.pause('suspend')
    jest.advanceTimersByTime(120000)
    await session.resume()
    session.stop()
    jest.advanceTimersByTime(60000)
    expect(fetch.mock.calls.map(([, options]) => JSON.parse(options.body).action))
      .toEqual(['heartbeat', 'heartbeat', 'suspend', 'heartbeat'])
  } finally { session.stop(); jest.useRealTimers() }
})

function mainFunctions(start, end, context) {
  const first = main.indexOf(start)
  const last = main.indexOf(end, first)
  expect(first).toBeGreaterThan(-1)
  expect(last).toBeGreaterThan(first)
  vm.runInNewContext(main.slice(first, last), context)
  return context
}

test('startup attendance offers optional sharing only after a current, successful clocked-out response', async () => {
  const screenshotService = {
    token: 'fixture', attendanceRevision: 1, getClockedIn: () => false,
    setClockedIn: jest.fn(), offerAssetSharing: jest.fn(),
  }
  const fetch = jest.fn()
  const native = mainFunctions('async function checkAttendanceAndStartCapture(', 'function handleLogout()', {
    screenshotService, APP_URL: 'https://example.invalid', require: () => fetch,
    isAuthenticated: true, logger: { log: jest.fn() },
  })
  const check = () => native.checkAttendanceAndStartCapture('fixture', 'u1', 3)
  fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ success: true, isClockedIn: true }) })
  const pending = check()
  screenshotService.attendanceRevision++ // a newer checkout arrived
  await pending
  expect(screenshotService.setClockedIn).not.toHaveBeenCalled()
  fetch.mockResolvedValueOnce({ ok: false, status: 503 })
  await check()
  expect(screenshotService.setClockedIn).toHaveBeenCalledWith(false, false)
  expect(screenshotService.offerAssetSharing).not.toHaveBeenCalled()
  fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ success: true, isClockedIn: false }) })
  await check()
  expect(screenshotService.offerAssetSharing).toHaveBeenCalledTimes(1)
})

test.each([true, false])('routine close never enters quit or checkout (tray available: %s)', hasTray => {
  const mainWindow = Object.assign(new EventEmitter(), {
    hide: jest.fn(), minimize: jest.fn(), isDestroyed: () => false,
  })
  const closed = { preventDefault: jest.fn() }
  const context = {
    mainWindow, tray: hasTray ? { isDestroyed: () => false } : null, isQuitting: false,
    isMaintenanceShutdownActive: () => false, handleSystemShutdown: jest.fn(),
  }
  const start = main.indexOf('function closeToTray()')
  const end = main.indexOf("mainWindow.on('closed'", start)
  vm.runInNewContext(main.slice(start, end) + '} setupWindowEvents()', context)
  mainWindow.emit('close', closed)
  expect(closed.preventDefault).toHaveBeenCalledTimes(1)
  expect(mainWindow.hide).toHaveBeenCalledTimes(hasTray ? 1 : 0)
  expect(mainWindow.minimize).toHaveBeenCalledTimes(hasTray ? 0 : 1)
  context.isQuitting = true
  mainWindow.emit('close', closed)
  expect(closed.preventDefault).toHaveBeenCalledTimes(1)
  expect(main).toContain("ipcMain.handle('close-window', function () {\n    closeToTray();")
})

test.each(platforms)('%s: recovery prompt defaults to No and only a checkout stops capture and refreshes the timecard', async platform => {
  const dialog = { showMessageBox: jest.fn(async () => ({ response: 0 })) }
  const setClockedIn = jest.fn(), send = jest.fn()
  const native = mainFunctions('async function askForceQuit(', 'async function confirmQuit()', {
    process: { platform }, dialog, isQuitting: false, isAuthenticated: true,
    mainWindow: { isDestroyed: () => false, webContents: { send } },
    screenshotService: { setClockedIn }, showNotification: jest.fn(),
  })
  expect(await native.askForceQuit({ count: 3, checkoutOn: 4 })).toBe(false)
  expect(dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({
    defaultId: 0, cancelId: 0, detail: expect.stringContaining('Confirming now clocks you out'),
  }))
  native.showForceQuitResult({ forceQuitCount: 3, checkedOut: false })
  native.showForceQuitResult(null)
  expect(setClockedIn).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  native.showForceQuitResult({ forceQuitCount: 4, checkedOut: true })
  expect(setClockedIn).toHaveBeenCalledWith(false)
  expect(send).toHaveBeenCalledWith('attendance-update', { type: 'check-out', reason: 'desktop_force_quit' })
})

test.each(['crash', 'quit', 'update', 'restored'])('destroyed window: %s', reason => {
  jest.useFakeTimers()
  try {
    const context = mainFunctions('function scheduleWindowRecreation()', '/**', {
      mainWindow: null, setTimeout, windowRecreateTimer: null, isQuitting: false,
      isMaintenanceShutdownActive: () => false, logger: { log: jest.fn() },
      recoverMainWindow: jest.fn(), showNotification: jest.fn(),
    })
    context.scheduleWindowRecreation()
    context.scheduleWindowRecreation()
    expect(jest.getTimerCount()).toBe(1)
    if (reason === 'quit') context.isQuitting = true
    if (reason === 'update') context.isMaintenanceShutdownActive = () => true
    if (reason === 'restored') context.mainWindow = { isDestroyed: () => false }
    jest.advanceTimersByTime(0)
    expect(context.recoverMainWindow).toHaveBeenCalledTimes(reason === 'crash' ? 1 : 0)
    expect(context.windowRecreateTimer).toBeNull()
  } finally { jest.useRealTimers() }
})

test.each(platforms)('%s: every installer must include the exact unpacked recovery helper', platform => {
  const path = require('node:path')
  const verify = require('../../desktop-app/scripts/verify-guardian')
  const build = require('../../desktop-app/package.json').build
  expect(build.afterPack).toBe('scripts/verify-guardian.js')
  expect(build.asarUnpack).toContain('src/guardian.js')
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'talio-package-test-'))
  const appDir = platform === 'darwin' ? 'Talio.app/Contents/Resources' : 'resources'
  const installed = path.join(root, appDir, 'app.asar.unpacked', 'src', 'guardian.js')
  const check = () => verify({ appOutDir: root, electronPlatformName: platform, packager: { appInfo: { productFilename: 'Talio' } } })
  try {
    expect(check).toThrow()
    fs.mkdirSync(path.dirname(installed), { recursive: true })
    fs.copyFileSync('desktop-app/src/guardian.js', installed)
    expect(check).not.toThrow()
    fs.appendFileSync(installed, '// modified')
    expect(check).toThrow('does not match source')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('single-page sign-in and logout propagate without duplicate registrations', () => {
  const window = {
    location: { pathname: '/dashboard' }, addEventListener: jest.fn(),
    electronAPI: { sendAuthData: jest.fn(async () => {}), logout: jest.fn(async () => {}) },
  }
  let tick
  const data = { token: 'test', user: JSON.stringify({ _id: 'u' }) }
  const env = { window, localStorage: { getItem: key => data[key] }, setInterval: fn => { tick = fn } }
  const webContents = { executeJavaScript: async script => vm.runInNewContext(script, env) }
  mainFunctions('function injectAuthListener()', 'function injectNetworkStatusListener()',
    { mainWindow: { webContents }, injectNetworkStatusListener: jest.fn() }).injectAuthListener()
  tick()
  expect(window.electronAPI.sendAuthData).toHaveBeenCalledTimes(1)
  delete data.token
  tick()
  tick()
  expect(window.electronAPI.logout).toHaveBeenCalledTimes(1)
  data.token = 'new'
  tick()
  expect(window.electronAPI.sendAuthData).toHaveBeenCalledTimes(2)
})

function windowsConsent() {
  const context = {
    bundledWatchdog: null,
    process: { platform: 'win32' }, app: { isPackaged: true }, store: new Map([['authToken', 'account-a']]),
    isQuitting: false, isDownloadingUpdate: false, isAuthenticated: true,
    APP_ORIGIN: 'https://app.talio.in', URL,
    mainWindow: {
      isDestroyed: () => false, isVisible: () => true, isFocused: () => true,
      webContents: { getURL: () => 'https://app.talio.in/dashboard', send: jest.fn() },
    },
    dialog: { showMessageBox: jest.fn(async () => ({ response: 0 })) },
    launchGuardian: jest.fn(), stopGuardian: jest.fn(), updateTrayMenu: jest.fn(),
    logger: { log: jest.fn() },
  }
  return mainFunctions('let recoveryPaused = false;', 'function launchGuardian()', context)
}

test('only the focused, authenticated Talio dashboard can request the Windows consent prompt', async () => {
  const context = windowsConsent()
  const handlers = {}
  context.ipcMain = { handle: (name, fn) => { handlers[name] = fn } }
  mainFunctions('function fromTalio(event)', "ipcMain.handle('logout'", context)
  const request = handlers['windows-recovery-request']
  const frame = { url: 'https://app.talio.in/dashboard' }
  const sender = context.mainWindow.webContents
  sender.mainFrame = frame
  const event = { sender, senderFrame: frame }
  await request({ ...event, senderFrame: { ...frame } })
  frame.url = 'https://other.invalid/dashboard'
  await request(event)
  frame.url = 'https://app.talio.in/login'
  await request(event)
  frame.url = 'https://app.talio.in/dashboard/app-info'
  context.isAuthenticated = false
  await request(event)
  context.isAuthenticated = true
  context.mainWindow.isFocused = () => false
  await request(event)
  expect(context.dialog.showMessageBox).not.toHaveBeenCalled()
  context.mainWindow.isFocused = () => true
  await request(event)
  expect(context.dialog.showMessageBox).toHaveBeenCalledTimes(1)
  expect(context.recoveryAllowed()).toBe(false)
})

test('dashboard Allow pairs the bundle even if legacy crash recovery was already enabled', async () => {
  const c = windowsConsent()
  c.bundledWatchdog = { connect: jest.fn(), stop: jest.fn() }
  c.desktopSession = { pulse: jest.fn() }
  c.initAutoLaunch = jest.fn()
  c.setWindowsRecovery(true)
  await c.offerWindowsRecovery('dashboard')
  expect(c.bundledWatchdog.connect).not.toHaveBeenCalled()
  c.dialog.showMessageBox.mockResolvedValue({ response: 1, checkboxChecked: true })
  await c.offerWindowsRecovery('dashboard')
  expect(c.dialog.showMessageBox).toHaveBeenCalledWith(c.mainWindow, expect.objectContaining({ buttons: ['Not now', 'Allow'] }))
  expect(c.initAutoLaunch).toHaveBeenCalledWith(true)
  expect(c.bundledWatchdog.connect).toHaveBeenCalledWith(true)
  c.setWindowsRecovery(false)
  expect(c.bundledWatchdog.stop).toHaveBeenCalledWith(true)
})

test('Windows recovery requires a native opt-in, can be declined and revoked', async () => {
  const c = windowsConsent()
  c.store.set('recoverCrashes', true)
  expect(c.recoveryAllowed()).toBe(false)
  await c.offerWindowsRecovery()
  await c.offerWindowsRecovery()
  expect(c.dialog.showMessageBox).toHaveBeenCalledTimes(1)
  expect(c.dialog.showMessageBox).toHaveBeenCalledWith(c.mainWindow, expect.objectContaining({
    cancelId: 0, defaultId: 0, detail: expect.stringContaining('No administrator rights'),
  }))
  expect(c.launchGuardian).not.toHaveBeenCalled()
  c.dialog.showMessageBox.mockResolvedValue({ response: 1 })
  await c.offerWindowsRecovery(true)
  expect(c.recoveryAllowed()).toBe(true)
  expect(c.launchGuardian).toHaveBeenCalledTimes(1)
  c.setWindowsRecovery(false)
  expect(c.recoveryAllowed()).toBe(false)
  expect(c.stopGuardian).toHaveBeenCalled()
  expect(c.store.has('autoLaunch')).toBe(false)
})

test.each(['old opt-out', 'signed out', 'background', 'external', 'update'])('Windows recovery skips %s', async reason => {
  const c = windowsConsent()
  if (reason === 'old opt-out') c.store.set('recoverCrashes', false)
  if (reason === 'signed out') c.isAuthenticated = false
  if (reason === 'background') c.mainWindow.isFocused = () => false
  if (reason === 'external') c.mainWindow.webContents.getURL = () => 'https://example.com/dashboard'
  if (reason === 'update') c.isDownloadingUpdate = true
  await c.offerWindowsRecovery()
  expect(c.dialog.showMessageBox).not.toHaveBeenCalled()
  expect(c.recoveryAllowed()).toBe(false)
})

test('concurrent prompts and account changes cannot grant Windows consent', async () => {
  const c = windowsConsent()
  c.dialog.showMessageBox.mockResolvedValue({ response: 1 })
  const pending = c.offerWindowsRecovery()
  await c.offerWindowsRecovery()
  expect(c.dialog.showMessageBox).toHaveBeenCalledTimes(1)
  // A separate pending choice must be discarded if the account changes.
  c.setWindowsRecovery(false)
  const nextChoice = c.offerWindowsRecovery(true)
  c.store.set('authToken', 'account-b')
  await Promise.all([pending, nextChoice])
  expect(c.recoveryAllowed()).toBe(false)
})

test('Windows startup respects OS settings unless explicitly chosen', async () => {
  const autoLauncher = { isEnabled: async () => false, enable: jest.fn() }
  const c = mainFunctions('async function initAutoLaunch', '// One visible', {
    app: { isPackaged: true }, process: { platform: 'win32' }, store: new Map(), autoLauncher, updateTrayMenu: jest.fn(),
  })
  await c.initAutoLaunch()
  expect(autoLauncher.enable).not.toHaveBeenCalled()
  await c.initAutoLaunch(true)
  expect(autoLauncher.enable).toHaveBeenCalledTimes(1)
})

test('packaged startup defaults on once and respects a subsequent system opt-out', async () => {
  let enabled = false
  const store = new Map()
  const autoLauncher = {
    isEnabled: async () => enabled, enable: jest.fn(async () => { enabled = true }),
    disable: jest.fn(async () => { enabled = false }),
  }
  const context = mainFunctions('async function initAutoLaunch', '// One visible', {
    app: { isPackaged: true }, process: { platform: 'darwin' }, store, autoLauncher, updateTrayMenu: jest.fn(),
  })
  await context.initAutoLaunch()
  expect(enabled).toBe(true)
  enabled = false
  await context.initAutoLaunch()
  expect(enabled).toBe(false)
  expect(autoLauncher.enable).toHaveBeenCalledTimes(1)
  await context.initAutoLaunch(true)
  expect(enabled).toBe(true)
})

test.each([
  ['cancel', [0], false, 0, 0],
  ['confirm', [1], false, 1, 0],
  ['offline and stay', [1, 0], true, 0, 1],
  ['offline and quit', [1, 1], true, 1, 0],
])('quit prompt: %s', async (_, choices, offline, quits, resumes) => {
  const dialog = { showMessageBox: jest.fn(async () => ({ response: choices.shift() })) }
  const app = { quit: jest.fn() }
  const preview = offline ? undefined : { monitored: false }
  const showClockOutDialog = jest.fn(async () => ({ response: choices.shift() }))
  const desktopSession = { pulse: jest.fn(async () => preview), pause: jest.fn(async () => { if (offline) throw Error('offline') }), resume: jest.fn() }
  const context = mainFunctions('async function confirmQuit()', "app.on('before-quit'", {
    mainWindow: {}, require: () => ({ showClockOutDialog }),
    dialog, app, desktopSession, isQuitting: false, store: new Map([['authToken', 'sample']]),
  })
  await context.confirmQuit()
  expect(showClockOutDialog).toHaveBeenCalledWith(context.mainWindow, preview)
  expect(dialog.showMessageBox).toHaveBeenCalledTimes(offline ? 1 : 0)
  expect(app.quit).toHaveBeenCalledTimes(quits)
  expect(desktopSession.resume).toHaveBeenCalledTimes(resumes)
  if (quits || resumes) expect(desktopSession.pause).toHaveBeenCalledWith('quit', preview)
  else expect(desktopSession.pause).not.toHaveBeenCalled()
})

test.each(['stay', 'clock out', 'shift changed', 'new login', 'other desktop'])('active shift quit: %s', async scenario => {
  const store = new Map([['authToken', 'a']])
  const preview = { monitored: true, willClockOut: scenario !== 'other desktop', attendanceId: 's' }
  const desktopSession = {
    pulse: async () => preview,
    pause: jest.fn(async () => { if (scenario === 'shift changed') throw Error('Shift changed') }),
    resume: jest.fn(),
  }
  const showClockOutDialog = jest.fn(async () => {
    if (scenario === 'new login') store.set('authToken', 'b')
    return { response: ['stay', 'other desktop'].includes(scenario) ? 0 : 1 }
  })
  const dialog = { showMessageBox: jest.fn(async () => ({ response: 0 })) }
  const app = { quit: jest.fn() }
  const native = mainFunctions('async function confirmQuit()', "app.on('before-quit'", {
    mainWindow: {}, require: () => ({ showClockOutDialog }), dialog, app, desktopSession, store, isQuitting: false,
  })
  await native.confirmQuit()
  expect(showClockOutDialog).toHaveBeenCalledWith(native.mainWindow, preview)
  expect(app.quit).toHaveBeenCalledTimes(scenario === 'clock out' ? 1 : 0)
  expect(desktopSession.resume).toHaveBeenCalledTimes(scenario === 'shift changed' ? 1 : 0)
  expect(desktopSession.pause).toHaveBeenCalledTimes(['clock out', 'shift changed'].includes(scenario) ? 1 : 0)
})

test.each([true, false])('window recovery obeys the minimum version gate (required: %s)', async required => {
  const loadApp = jest.fn()
  const context = mainFunctions('function recoverMainWindow()', 'function scheduleWindowRecreation()', {
    clearTimeout, loadTimeout: null, navigationSafetyTimer: null, isQuitting: false, isDownloadingUpdate: false,
    createWindow: jest.fn(), setupNetworkMonitoring: jest.fn(), restoreSavedAuthentication: jest.fn(),
    store: new Map([['hasSeenWelcome', true]]), mainWindow: { isDestroyed: () => false },
    checkForceUpdate: async () => required, loadApp,
  })
  context.recoverMainWindow()
  await Promise.resolve()
  expect(loadApp).toHaveBeenCalledTimes(required ? 0 : 1)
})

function recoveryHelper(watchdog = null) {
  const children = []
  const context = {
    process: { platform: 'win32', execPath: 'Talio.exe', resourcesPath: 'res', env: {} }, app: { isPackaged: true },
    store: new Map([['windowsRecoveryConsentV1', true]]), path: require('node:path'),
    isQuitting: false, isDownloadingUpdate: false, isAuthenticated: true, bundledWatchdog: watchdog,
    mainWindow: null, updateTrayMenu: jest.fn(), showNotification: jest.fn(), logger: { log: jest.fn() },
    timers: [], setTimeout: (fn, ms) => { context.timers.push([fn, ms]); return { unref() {} } },
    spawn: jest.fn(() => {
      const child = new (require('node:events').EventEmitter)()
      Object.assign(child, { connected: true, exitCode: null, killed: false })
      children.push(child)
      return child
    }),
    Date,
  }
  mainFunctions('let guardian = null;', 'function stopGuardian()', context)
  mainFunctions('let interruptedAt = 0;', 'function reviewInterruption', context)
  return { context, children }
}

test('an unexpected crash-helper exit restarts it instead of showing a paused warning', () => {
  const { context, children } = recoveryHelper()
  context.launchGuardian()
  expect(context.windowsRecoveryStatus().recovery).toBe('connected')
  for (let exit = 0; exit < 3; exit++) {
    children[exit].connected = false
    children[exit].emit('close')
    expect(context.windowsRecoveryStatus().recovery).toBe('unavailable')
    const [restart, delay] = context.timers.shift()
    expect(delay).toBe(3000)
    restart()
    expect(context.windowsRecoveryStatus().recovery).toBe('connected')
  }
  expect(context.showNotification).not.toHaveBeenCalled()
  children[3].emit('close')
  expect(context.timers).toHaveLength(0)
  expect(context.windowsRecoveryStatus().recovery).toBe('paused')
  expect(context.showNotification).toHaveBeenCalledWith('Crash recovery paused', expect.any(String))
})

test('a running Watchdog reports recovery as connected even when the crash helper is paused', () => {
  const watchdog = { status: jest.fn(() => 'running'), connect: jest.fn() }
  const { context, children } = recoveryHelper(watchdog)
  context.launchGuardian()
  for (let exit = 0; exit < 4; exit++) {
    children[exit].emit('close')
    context.timers.shift()?.[0]()
  }
  expect(context.windowsRecoveryStatus().recovery).toBe('connected')
  watchdog.status.mockReturnValue('connecting')
  expect(context.windowsRecoveryStatus().recovery).toBe('paused')
  context.store.delete('windowsRecoveryConsentV1')
  watchdog.status.mockReturnValue('running')
  expect(context.windowsRecoveryStatus().recovery).toBe('disabled')
})

test('a helper that stops while Talio quits is not restarted', () => {
  const { context, children } = recoveryHelper()
  context.launchGuardian()
  context.isQuitting = true
  children[0].emit('close')
  expect(context.timers).toHaveLength(0)
  expect(context.showNotification).not.toHaveBeenCalled()
})

test('Talio opened while setup is still installing steps aside for the updater', () => {
  const start = main.indexOf('app.whenReady().then(async function () {')
  const block = main.slice(start, main.indexOf('store.set(\'desktopSessionId\'', start))
  expect(block).toMatch(/store\.get\('windowsUpdateTarget'\)/)
  expect(block).toMatch(/installing !== app\.getVersion\(\) && await windowsUpdateRunning\(\)/)
  expect(block).toMatch(/app\.exit\(0\);\s*return;/)
  expect(main.indexOf('await windowsUpdateRunning()')).toBeLessThan(main.search(/launchGuardian\(\);\r?\n\s*createWindow\(\);/))
})
