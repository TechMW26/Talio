import { enrollmentStep, faceAngle, keepsSetupProgress } from '@/lib/faceClock/enrollment'
import { readScan } from '@/lib/faceClock/recognition.server'
import { detect, guidance } from '@/lib/faceClock/vision'

jest.mock('@/lib/faceClock/vision', () => ({
  ...jest.requireActual('@/lib/faceClock/vision'), detect: jest.fn(), align: jest.fn(),
}))
jest.mock('onnxruntime-web', () => ({
  env: { wasm: {} }, Tensor: class {},
  InferenceSession: { create: async () => ({ run: async () => ({ fc1: { data: [1, 0] } }) }) },
}))
jest.mock('sharp', () => () => ({
  removeAlpha() { return this }, toColourspace() { return this }, raw() { return this },
  async toBuffer() { return { info: { width: 640, height: 640, channels: 3 }, data: [] } },
}))

const face = ratio => ({
  x: 210, y: 160, w: 220, h: 290, score: 0.99,
  points: [[270, 270], [370, 270], [270 + ratio * 100, 320], [285, 360], [355, 360]],
})

test.each([[0.64, 0.36], [0.36, 0.64]])('continuous sweep starting at %s orders the clearest frames for the server', (first, last) => {
  const scan = { frames: [] }
  let now = 0
  const step = (angle, delay = 90) => enrollmentStep(scan, face(angle), now += delay, () => angle)
  step(0.53)
  step(0.5)
  expect(step(0.51).turn).toBe(-1)
  step(first)
  expect(step(first).turn).toBe(first > 0.5 ? 1 : -1)
  expect(step(0.5).progress).toBeCloseTo(2 / 3)
  step(last)
  expect(step(last).progress).toBe(1)
  expect(scan.frames).toEqual([0.5, 0.64, 0.36])
})

test('a single frame, stale burst, extreme turn or the same side twice cannot complete setup', () => {
  const scan = { frames: [] }
  let now = 0
  const step = (angle, delay = 90) => enrollmentStep(scan, face(angle), now += delay, () => angle)
  step(0.5)
  expect(step(0.5, 450).progress).toBe(0)
  step(0.5)
  step(0.5)
  for (const angle of [0.65, 0.5, 0.78, 0.78, 0.35, 0.5]) step(angle)
  expect(scan.frames).toEqual([0.5])
  step(0.65)
  step(0.65)
  step(0.65)
  step(0.65)
  expect(scan.frames).toEqual([0.5, 0.65])
})

test('a duplicated camera image waits for a fresh sample instead of submitting a rejected scan', () => {
  const scan = { frames: ['front'], front: 0.5 }
  enrollmentStep(scan, face(0.64), 0, () => 'front')
  enrollmentStep(scan, face(0.64), 100, () => 'front')
  expect(scan.frames).toEqual(['front'])
  enrollmentStep(scan, face(0.64), 200, () => 'fresh')
  expect(scan.frames).toEqual(['front', 'fresh'])
})

test('a lost setup face gets actionable recovery, not a kiosk attendance error', async () => {
  detect.mockResolvedValueOnce([])
  await expect(readScan(['/9j/AAAA', '/9j/BBBB', '/9j/CCCC'])).rejects.toMatchObject({
    status: 422, publicMessage: 'Face lost. Try again in even light.',
  })
})

test('a head tilt alone is still a forward pose', () => {
  expect(faceAngle([[0, 0], [80, 60], [10, 70]])).toBeCloseTo(0.5)
})

test('only setup requires three angles; kiosk accepts steady distinct frames', async () => {
  const frames = ['/9j/AAAA', '/9j/BBBB', '/9j/CCCC']
  const verify = (angles, mode) => {
    for (const ratio of angles) detect.mockResolvedValueOnce([face(ratio)])
    return readScan(frames, mode)
  }
  await expect(verify([0.5, 0.65, 0.35])).resolves.toHaveLength(3)
  await expect(verify([0.5, 0.5, 0.5])).rejects.toMatchObject({ status: 422 })
  await expect(verify([0.5, 0.35, 0.65])).rejects.toMatchObject({ status: 422 })
  await expect(verify([0.5, 0.5, 0.5], 'kiosk')).resolves.toHaveLength(3)
  await expect(readScan(Array(3).fill(frames[0]), 'kiosk')).rejects.toMatchObject({ status: 422 })
})

test('setup keeps captured angles through a short quality dip, never through a second face', () => {
  const current = { last: 1000 }
  expect(keepsSetupProgress(current, [], 2400)).toBe(true)
  expect(keepsSetupProgress(current, [face(0.66)], 2400)).toBe(true)
  expect(keepsSetupProgress(current, [face(0.66), face(0.5)], 1100)).toBe(false)
  expect(keepsSetupProgress(current, [face(0.66)], 2600)).toBe(false)
  expect(keepsSetupProgress(null, [], 1100)).toBe(false)
})

test('server accepts small JPEG drift on frames the camera passed; the live camera stays strict', async () => {
  const drifted = ratio => ({ ...face(ratio), score: 0.8, points: [[270, 270], [312, 270], [270 + ratio * 42, 320], [285, 360], [355, 360]] })
  expect(guidance([drifted(0.5)])).toBe('Face the camera in good light')
  expect(guidance([drifted(0.5)], true)).toBe('')
  for (const ratio of [0.5, 0.65, 0.35]) detect.mockResolvedValueOnce([drifted(ratio)])
  await expect(readScan(['/9j/AAAA', '/9j/BBBB', '/9j/CCCC'])).resolves.toHaveLength(3)
  expect(guidance([{ ...face(0.5), score: 0.76 }], true)).toBe('Face the camera in good light')
  expect(guidance([face(0.5), face(0.5)], true)).toBe('Only one person at a time')
})
