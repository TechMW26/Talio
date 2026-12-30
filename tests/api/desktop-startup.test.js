const fs = require('fs')
const vm = require('vm')
const source = fs.readFileSync('desktop-app/src/main.js', 'utf8')

function versionCheck(fetch) {
  const start = source.indexOf('function getUpdateAssetName(')
  const end = source.indexOf('async function showUpdateScreenAndDownload', start)
  const showUpdateScreenAndDownload = jest.fn()
  const context = {
    fetch, MIN_VERSION_CHECK_URL: 'https://app.talio.in/api/desktop/min-version',
    app: { isPackaged: true, getVersion: () => '6.0.40' }, logger: { log: jest.fn() },
    process: { platform: 'darwin', arch: 'arm64' },
    store: { get: jest.fn() },
    mainWindow: { isDestroyed: () => false }, isQuitting: false, isDownloadingUpdate: false,
    releasePackage: require('../../desktop-app/src/desktopUpdate').releasePackage,
    AbortSignal: { timeout: jest.fn(() => ({ deadline: 8000 })) },
    showUpdateScreenAndDownload,
  }
  const checks = source.slice(source.indexOf('async function fetchDesktopRelease()'), source.indexOf('/**\n * Parse CSS rgb'))
  vm.runInNewContext(source.slice(start, end) + checks + '\nthis.check = checkForceUpdate', context)
  return { context, showUpdateScreenAndDownload }
}

test('minimum-version request carries a bounded deadline', async () => {
  const fetch = jest.fn(async () => ({ ok: true, json: async () => ({ minVersion: '6.0.30' }) }))
  const { context } = versionCheck(fetch)
  expect(await context.check()).toBe(false)
  expect(context.AbortSignal.timeout).toHaveBeenCalledWith(8000)
  expect(fetch.mock.calls[0][1].signal).toEqual({ deadline: 8000 })
})

test.each(['request', 'body'])('timed out %s returns to the existing offline startup flow', async phase => {
  const failure = () => { throw new Error('TimeoutError') }
  const fetch = phase === 'request' ? failure : async () => ({ ok: true, json: failure })
  const { context, showUpdateScreenAndDownload } = versionCheck(fetch)
  expect(await context.check()).toBe(false)
  expect(showUpdateScreenAndDownload).not.toHaveBeenCalled()
})

const release = {
  minVersion: '4.2.0', latestVersion: '6.0.41', updatePlatforms: ['darwin', 'win32'],
  packages: Object.fromEntries(['Talio-6.0.41-arm64.dmg', 'Talio-6.0.41-x64.dmg', 'Talio.Setup.6.0.41.exe']
    .map(name => [name, { size: 4000, sha256: 'f'.repeat(64) }])),
}

test.each([
  ['darwin','arm64','Talio-6.0.41-arm64.dmg'], ['darwin','x64','Talio-6.0.41-x64.dmg'],
  ['win32','x64','Talio.Setup.6.0.41.exe'],
])('starts %s %s before loadApp without a prompt even above minimum', async (platform, arch, name) => {
  const { context, showUpdateScreenAndDownload } = versionCheck(async () => ({ ok: true, json: async () => release }))
  context.process = { platform, arch }
  expect(await context.check()).toBe(true)
  expect(showUpdateScreenAndDownload).toHaveBeenCalledWith({ name, version: '6.0.41', size: 4000, sha256: 'f'.repeat(64) })
})

test.each([{ packages: {} }, { updatePlatforms: [] }, { latestVersion: '6.0.40' }, { latestVersion: '../6.0.41' }])(
  'never installs an unverified or old release %j', async change => {
    const { context, showUpdateScreenAndDownload } = versionCheck(async () => ({ ok: true, json: async () => ({ ...release, ...change }) }))
    expect(await context.check()).toBe(false)
    expect(showUpdateScreenAndDownload).not.toHaveBeenCalled()
  })

test('Windows returns to web recovery after a failed install but accepts a newer target', async () => {
  const { context, showUpdateScreenAndDownload } = versionCheck(async () => ({ ok: true, json: async () => release }))
  context.process = { platform: 'win32', arch: 'x64' }
  context.store.get.mockReturnValueOnce(release.latestVersion)
  expect(await context.check()).toBe(false)
  expect(showUpdateScreenAndDownload).not.toHaveBeenCalled()
  context.store.get.mockReturnValueOnce('6.0.39')
  expect(await context.check()).toBe(true)
  expect(showUpdateScreenAndDownload).toHaveBeenCalledTimes(1)
})

test('startup neither awaits permission UI nor leaves its rejection unhandled', () => {
  const startup = source.slice(source.indexOf('app.whenReady().then(async function ()'))
  expect(startup).not.toContain('await requestPermissions()')
  expect(startup).toContain('requestPermissions().catch(function ()')
  const native = fs.readFileSync('desktop-app/src/miraComputer.js', 'utf8')
  expect(native).toContain('await ensurePermissions()')
  expect(native).toContain("systemPreferences.getMediaAccessStatus('screen') !== 'granted'")
})
