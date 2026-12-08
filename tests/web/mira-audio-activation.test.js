import { confirmMiraAudio } from '@/lib/miraAudioCapture'
import { startMiraLocalRecognition } from '@/lib/miraWakeWord'

test('wake requests the microphone even if autoplay never resolves the first resume', async () => {
  const context = { state: 'suspended', resume: jest.fn(() => new Promise(() => {})), close: jest.fn(async () => {}) }
  window.AudioContext = jest.fn(() => context)
  const mic = jest.fn(async () => { throw new DOMException('Microphone permission denied', 'NotAllowedError') })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: mic } })
  await expect(startMiraLocalRecognition({ wakeOnly: true })).rejects.toMatchObject({ name: 'NotAllowedError' })
  expect(mic).toHaveBeenCalledTimes(1)
  expect(context.close).toHaveBeenCalledTimes(1)
})

test('a browser that still needs a gesture reports recovery rather than hanging', async () => {
  jest.useFakeTimers()
  try {
    const context = { state: 'suspended', resume: () => new Promise(() => {}) }
    const checked = expect(confirmMiraAudio(context)).rejects.toThrow('Click Enable')
    await jest.advanceTimersByTimeAsync(2000)
    await checked
  } finally { jest.useRealTimers() }
})
