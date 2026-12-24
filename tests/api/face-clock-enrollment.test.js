import { enrollmentStep, faceAngle } from '@/lib/faceClock/enrollment'
import { readScan } from '@/lib/faceClock/recognition.server'
import { detect } from '@/lib/faceClock/vision'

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

test('captures three steady poses; waiting, turning the wrong way and brief movements cannot advance', () => {
  const scan = { frames: [] }
  let now = 0
  const hold = (angle, count = 6) => {
    let result
    for (let i = 0; i < count; i++) result = enrollmentStep(scan, face(angle), now += 200, () => angle)
    return result
  }
  expect(hold(0.74).progress).toBe(0)
  expect(hold(0.5).progress).toBeCloseTo(1 / 3)
  expect(hold(0.5, 20).turn).toBe(-1)
  hold(0.65, 3)
  hold(0.35)
  hold(0.65, 3)
  expect(scan.frames).toEqual([0.5])
  hold(0.65, 3)
  expect(hold(0.65).turn).toBe(1)
  expect(hold(0.36).progress).toBe(1)
  expect(scan.frames).toEqual([0.5, 0.65, 0.36])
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
