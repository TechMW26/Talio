import { openClock, saveClock } from '@/lib/client/clockDirectory'
import { faceRequest } from '@/lib/client/faceClock'

jest.mock('@/lib/client/faceClock', () => ({ faceRequest: jest.fn() }))
beforeEach(() => { localStorage.clear(); faceRequest.mockReset() })

test('a remembered organisation opens only after device verification', async () => {
  saveClock('studio')
  faceRequest.mockResolvedValue({ company: 'Studio' })
  expect(await openClock()).toEqual({ path: '/clock/studio' })
  expect(faceRequest).toHaveBeenCalledWith({ action: 'status' }, 'studio', undefined)
  expect(faceRequest).toHaveBeenCalledTimes(1)
})

test('offline preserves the selection; revoked devices return to listed organisations', async () => {
  saveClock('studio')
  faceRequest.mockRejectedValueOnce(new Error('Offline'))
  await expect(openClock()).rejects.toThrow('Offline')
  expect(localStorage.getItem('talio:paired-clock')).toBe('studio')
  faceRequest.mockRejectedValueOnce({ status: 401 }).mockResolvedValueOnce({ organisations: [
    { slug: 'studio', name: 'Studio' }, { slug: '../invalid', name: 'Invalid' },
  ] })
  expect(await openClock()).toEqual({ organisations: [{ slug: 'studio', name: 'Studio' }] })
  expect(localStorage.getItem('talio:paired-clock')).toBeNull()
})
