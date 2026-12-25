const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createHash } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { EventEmitter } = require('node:events')
const { downloadFile, downloadUpdate, loadUpdatePage } = require('../../desktop-app/src/desktopUpdate')

const url = 'https://github.com/TechMW26/Talio/releases/download/v6.0.41/Talio-6.0.41-arm64.dmg'
const file = '/Applications/Talio.app/Contents/Resources/app.asar/src/update.html'
const payload = Buffer.alloc(8192, 17)
const release = { size: payload.length, sha256: createHash('sha256').update(payload).digest('hex') }
let dir, target
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'talio-test-update-'))
  target = path.join(dir, 'fixture.dmg')
})
afterEach(() => {
  jest.useRealTimers()
  fs.rmSync(target, { force: true })
  fs.rmdirSync(dir)
})

test.each(['before', 'after'])('cancelled dashboard navigation %s updater load does not strand it', async order => {
  const webContents = new EventEmitter()
  let location = 'https://app.talio.in/dashboard'
  webContents.getURL = () => location
  webContents.isLoadingMainFrame = () => false
  const loaded = () => {
    location = pathToFileURL(file).href
    webContents.emit('did-finish-load')
  }
  const win = { webContents, isDestroyed: () => false, loadFile: async () => {
    if (order === 'after') loaded()
    else setImmediate(loaded)
    throw new Error(" (-3) loading 'https://app.talio.in/dashboard'")
  } }
  await expect(loadUpdatePage(win, file)).resolves.toBeUndefined()
  expect(webContents.listenerCount('did-finish-load')).toBe(0)
})

test('a cancelled navigation without the real local page times out', async () => {
  jest.useFakeTimers()
  const webContents = Object.assign(new EventEmitter(), { getURL: () => 'https://app.talio.in/dashboard' })
  const win = { webContents, isDestroyed: () => false, loadFile: async () => { throw Error('(-3)') } }
  const check = expect(loadUpdatePage(win, file)).rejects.toThrow('timed out')
  await jest.advanceTimersByTimeAsync(12001)
  await check
})

test('GitHub redirect and chunked body use verified release size without Content-Length', async () => {
  const request = jest.fn()
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://release-assets.githubusercontent.com/fixture' } }))
    .mockResolvedValueOnce(new Response(payload))
  const report = jest.fn()
  await downloadFile(url, target, release, report, { request })
  expect(fs.readFileSync(target)).toEqual(payload)
  expect(report).toHaveBeenCalledWith(expect.objectContaining({ percent: 100, transferred: payload.length, total: payload.length }))
  expect(report).toHaveBeenLastCalledWith({ type: 'update-verifying' })
})

test.each(['truncated', 'tampered', 'redirect'])('rejects %s packages and removes partial files', async reason => {
  const request = async () => reason === 'redirect'
    ? new Response(null, { status: 302, headers: { location: 'https://example.org/setup.exe' } })
    : new Response(reason === 'tampered' ? Buffer.alloc(payload.length) : payload.subarray(0, 1024))
  await expect(downloadFile(url, target, release, jest.fn(), { request })).rejects.toThrow()
  expect(fs.existsSync(target)).toBe(false)
})

test.each(['headers', 'body'])('a stalled %s request stops and can be retried', async phase => {
  const request = async (_, { signal }) => {
    if (phase === 'headers') return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(payload.subarray(0, 10))
      signal.addEventListener('abort', () => controller.error(signal.reason))
    } }))
  }
  await expect(downloadFile(url, target, release, jest.fn(), { request, idleMs: 80 })).rejects.toThrow('stalled')
  expect(fs.existsSync(target)).toBe(false)
  await downloadFile(url, target, release, jest.fn(), { request: async () => new Response(payload) })
})

test('stalled update retries automatically and stops at three attempts', async () => {
  const transfer = jest.fn(async () => { throw Error('stalled') })
  const report = jest.fn()
  await expect(downloadUpdate(url, target, release, report, new AbortController().signal, transfer)).rejects.toThrow('stalled')
  expect(transfer).toHaveBeenCalledTimes(3)
  expect(report).toHaveBeenLastCalledWith({ type: 'update-retrying', attempt: 3 })
})
