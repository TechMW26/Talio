import { act, renderHook } from '@testing-library/react'
import useStationLocation, { nextStationFix } from '@/hooks/useStationLocation'
import { faceRequest, position } from '@/lib/client/faceClock'

jest.mock('@/lib/client/faceClock', () => ({ position: jest.fn(), faceRequest: jest.fn() }))
afterEach(() => { jest.useRealTimers(); jest.resetAllMocks() })

const shift = { start: '09:00', timezone: 'Asia/Kolkata', days: ['thursday'] }

test('startup and five minutes before the local shift only, deduplicating companies with the same start', async () => {
  jest.useFakeTimers({ now: Date.parse('2026-12-24T03:20:00Z') })
  const device = { shifts: [shift, { ...shift, timezone: 'UTC', start: '03:30' }] }
  position.mockResolvedValue({ latitude: 23, longitude: 75, accuracy: 8 })
  faceRequest.mockResolvedValue({ station: 'snapshot' })
  const { rerender, result, unmount } = renderHook(() => useStationLocation('demo', device))
  await act(() => jest.advanceTimersByTimeAsync(1))
  expect(result.current.station).toBe('snapshot')
  rerender()
  window.dispatchEvent(new Event('online'))
  await act(() => jest.advanceTimersByTimeAsync(299998))
  expect(position).toHaveBeenCalledTimes(1)
  await act(() => jest.advanceTimersByTimeAsync(1))
  expect(position).toHaveBeenCalledTimes(2)
  await act(() => jest.advanceTimersByTimeAsync(8 * 3600000))
  expect(position).toHaveBeenCalledTimes(2)
  expect(faceRequest).toHaveBeenCalledTimes(2)
  unmount()
})

test('a midnight shift refreshes on the prior day and skips non-working days', () => {
  const shifts = [{ ...shift, start: '00:02' }]
  const next = nextStationFix(shifts, Date.parse('2026-12-22T16:00:00Z'))
  expect(new Date(next).toISOString()).toBe('2026-12-23T18:27:00.000Z')
  expect(nextStationFix(shifts, next)).toBe(next + 7 * 86400000)
})

test('a lost station upload retries the same reading without requesting GPS again', async () => {
  jest.useFakeTimers()
  const device = { shifts: [] }
  position.mockResolvedValue({ latitude: 23, longitude: 75, accuracy: 8 })
  faceRequest.mockRejectedValueOnce({ transient: true }).mockResolvedValue({ station: 'recovered' })
  const { result, unmount } = renderHook(() => useStationLocation('demo', device))
  await act(() => jest.advanceTimersByTimeAsync(16000))
  expect(position).toHaveBeenCalledTimes(1)
  expect(result.current.station).toBe('recovered')
  unmount()
})
