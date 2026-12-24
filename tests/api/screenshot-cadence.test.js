import { SCREENSHOT_CAPTURE_INTERVAL_MS, isEarlySessionCapture, getNextAllowedCaptureTime } from '@/lib/productivitySessionRules'
import { GET, POST } from '@/app/api/settings/screenshot-interval/route'
import { getAuthAndDatabase } from '@/lib/auth'
jest.mock('next/server', () => ({ NextResponse: { json: (body, init) => new Response(JSON.stringify(body), init) } }))
jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('electron', () => ({ screen: { getPrimaryDisplay: () => ({ id: 1, workAreaSize: { width: 1024, height: 768 } }) } }), { virtual: true })
jest.mock(require.resolve('node-fetch', { paths: [require('path').resolve(__dirname, '../../desktop-app/src')] }), () => jest.fn())
jest.mock('../../desktop-app/src/logger', () => ({ log: jest.fn() }))
jest.mock('../../desktop-app/src/offlineQueue', () => ({ initialize: jest.fn(), reset: jest.fn(), setOnlineStatus: jest.fn(), add: jest.fn() }))
const service = require('../../desktop-app/src/screenshotService')
const queue = require('../../desktop-app/src/offlineQueue')
const desktopFetch = require(require.resolve('node-fetch', { paths: [require('path').resolve(__dirname, '../../desktop-app/src')] }))

test('server policy requires exactly four minutes between scheduled captures', () => {
  const date = new Date('2026-09-26T08:00:00Z')
  expect(SCREENSHOT_CAPTURE_INTERVAL_MS).toBe(240000)
  expect(isEarlySessionCapture(date, new Date(+date + 239999))).toBe(true)
  expect(isEarlySessionCapture(date, new Date(+date + 240000))).toBe(false)
  expect(+getNextAllowedCaptureTime(date) - date).toBe(240000)
})

test('old saved per-user settings cannot override the fixed policy', async () => {
  const row = { _id: 'u', role: 'admin', isActive: true, settings: { screenshotInterval: 30 } }
  const update = jest.fn(async (_collection, _id, change) => change(row))
  getAuthAndDatabase.mockResolvedValue({ success: true, user: row, database: { get: jest.fn(async () => row), mutate: update } })
  expect((await (await GET({})).json()).interval).toBe(4)
  expect((await POST({ json: async () => ({ interval: 3 }) })).status).toBe(400)
  expect(update).not.toHaveBeenCalled()
  expect((await POST({ json: async () => ({ interval: 4 }) })).status).toBe(200)
})

test('desktop timer fires every four minutes, not three', () => {
  jest.useFakeTimers()
  const capture = jest.spyOn(service, 'captureScreen').mockResolvedValue(null)
  try {
    service.userRole = 'employee'; service.isClockedIn = true
    service.start()
    expect(capture).toHaveBeenCalledTimes(1)
    jest.advanceTimersByTime(60000)
    service.start()
    jest.advanceTimersByTime(179999)
    expect(capture).toHaveBeenCalledTimes(1)
    jest.advanceTimersByTime(1)
    expect(capture).toHaveBeenCalledTimes(2)
  } finally { service.stop(); capture.mockRestore(); jest.useRealTimers() }
})

test('restarts cannot capture early and existing clock-in and permission guards remain active', async () => {
  desktopFetch.mockResolvedValue({ ok: true, json: async () => ({ success: true, data: { screenshotsEnabled: true } }) })
  jest.useFakeTimers()
  service.userRole = 'employee'; service.isClockedIn = true; service.isCapturing = true
  service.lastScheduledCaptureAt = null
  service.getDesktopSources = jest.fn().mockResolvedValue([])
  const size = jest.spyOn(service, 'getOptimalSize').mockReturnValue({ width: 100, height: 100 })
  service.checkPermission = () => 'granted'
  try {
    await service.captureScreen('session_start')
    await service.captureScreen('session_start')
    expect(service.getDesktopSources).toHaveBeenCalledTimes(1)
    jest.advanceTimersByTime(240000)
    await service.captureScreen('automatic')
    expect(service.getDesktopSources).toHaveBeenCalledTimes(2)
    jest.advanceTimersByTime(240000)
    service.checkPermission = () => 'denied'
    await service.captureScreen('automatic')
    service.isClockedIn = false
    await service.captureScreen('session_start')
    expect(service.getDesktopSources).toHaveBeenCalledTimes(2)
  } finally { service.stop(); size.mockRestore(); jest.useRealTimers() }
})

test('disabled policy and network failures never capture pixels', async () => {
  service.userRole = 'employee'; service.isClockedIn = true; service.isCapturing = true
  service.getDesktopSources = jest.fn()
  const fetch = desktopFetch
  fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ success: true, data: { screenshotsEnabled: false } }) })
  await service.captureScreen('automatic')
  fetch.mockRejectedValueOnce(new Error('offline'))
  await service.captureScreen('automatic')
  expect(service.getDesktopSources).not.toHaveBeenCalled()
  service.stop()
})

describe('company laptop sharing', () => {
  let config, policy, uploads
  beforeEach(() => {
    jest.useFakeTimers()
    service.reset()
    service.setOnlineStatus(true)
    service.lastScheduledCaptureAt = null
    desktopFetch.mockReset()
    queue.add.mockClear()
    policy = { screenshotsEnabled: true, allowClockedOutScreenshots: true, assetCaptureAllowed: true }
    uploads = []
    desktopFetch.mockImplementation(async (url, options) => {
      if (url.endsWith('/api/settings/productivity')) return { ok: true, json: async () => ({ success: true, data: policy }) }
      uploads.push(options)
      return { ok: true, json: async () => ({ success: true }) }
    })
    config = {
      userId: 'fixture', role: 'employee', token: 'fake', assetCode: 'LT-1',
      checkPermission: () => 'granted', showAssetSharing: jest.fn(async () => () => true),
      getDesktopSources: jest.fn(async () => [{ display_id: '1', thumbnailJPEG: Buffer.alloc(1500).toString('base64') }]),
    }
    service.initialize(config)
  })
  afterEach(() => { service.reset(); jest.useRealTimers() })

  test.each(['screenshotsEnabled', 'allowClockedOutScreenshots', 'assetCaptureAllowed'])('%s is required before prompting', async field => {
    policy[field] = false
    expect(await service.offerAssetSharing()).toBe(false)
    expect(config.showAssetSharing).not.toHaveBeenCalled()
    expect(config.getDesktopSources).not.toHaveBeenCalled()
  })
  test.each([{ assetCode: '' }, { role: 'HR' }, { role: 'admin' }, { token: null }])('does not offer on ineligible device or user %j', async change => {
    service.initialize({ ...config, ...change })
    expect(await service.offerAssetSharing()).toBe(false)
    expect(desktopFetch).not.toHaveBeenCalled()
  })
  test('decline, repeated auth, manual retry and Stop do not change attendance', async () => {
    config.showAssetSharing.mockResolvedValueOnce(null)
    expect(await service.offerAssetSharing()).toBe(false)
    service.initialize(config)
    expect(await service.offerAssetSharing()).toBe(false)
    expect(config.showAssetSharing).toHaveBeenCalledTimes(1)
    expect(config.getDesktopSources).not.toHaveBeenCalled()
    expect(await service.offerAssetSharing(true)).toBe(true)
    await jest.advanceTimersByTimeAsync(0)
    expect(uploads[0].headers['x-talio-asset-code']).toBe('LT-1')
    expect(uploads[0].body.getBuffer().toString()).toContain('\r\nasset\r\n')
    service.initialize(config)
    await service.manualCapture()
    await jest.advanceTimersByTimeAsync(239999)
    expect(uploads).toHaveLength(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(uploads).toHaveLength(2)
    config.showAssetSharing.mock.calls[1][0].stop()
    expect(uploads[1].signal.aborted).toBe(true)
    expect(service.isClockedIn).toBe(false)
    await jest.advanceTimersByTimeAsync(240000)
    expect(uploads).toHaveLength(2)
  })
  test('normal attendance resumes, then checkout requires new consent and respects cadence', async () => {
    await service.offerAssetSharing()
    await jest.advanceTimersByTimeAsync(0)
    service.setClockedIn(true)
    expect(service.assetSession).toBeNull()
    await jest.advanceTimersByTimeAsync(240000)
    expect(uploads[1].headers['x-talio-asset-code']).toBeUndefined()
    service.setClockedIn(false)
    await jest.advanceTimersByTimeAsync(0)
    expect(config.showAssetSharing).toHaveBeenCalledTimes(2)
    expect(uploads).toHaveLength(2)
    await jest.advanceTimersByTimeAsync(240000)
    expect(uploads[2].headers['x-talio-asset-code']).toBe('LT-1')
  })
  test('expires after an hour with no capture at expiry', async () => {
    await service.offerAssetSharing()
    await jest.advanceTimersByTimeAsync(3600000)
    expect(uploads).toHaveLength(15)
    expect(service.isCapturing).toBe(false)
  })
  test.each(['revoked', 'offline', 'hidden', 'permission denied', 'logout'])('stops before next capture: %s', async reason => {
    await service.offerAssetSharing()
    await jest.advanceTimersByTimeAsync(0)
    if (reason === 'revoked') policy.assetCaptureAllowed = false
    if (reason === 'offline') service.setOnlineStatus(false)
    if (reason === 'hidden') service.assetSession.visible = () => false
    if (reason === 'permission denied') service.checkPermission = () => 'denied'
    if (reason === 'logout') service.reset()
    await jest.advanceTimersByTimeAsync(240000)
    expect(service.isCapturing).toBe(false)
    expect(config.getDesktopSources).toHaveBeenCalledTimes(1)
    expect(queue.add).not.toHaveBeenCalled()
  })
  test('stopping mid-capture discards the result', async () => {
    config.getDesktopSources.mockImplementationOnce(async () => {
      service.stopAssetSharing()
      return [{ display_id: '1', thumbnailJPEG: Buffer.alloc(1500).toString('base64') }]
    })
    await service.offerAssetSharing()
    await jest.advanceTimersByTimeAsync(0)
    expect(config.getDesktopSources).toHaveBeenCalled()
    expect(uploads).toHaveLength(0)
    expect(queue.add).not.toHaveBeenCalled()
  })
})
