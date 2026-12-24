import { act, renderHook, waitFor } from '@testing-library/react'
import useFaceGuide from '@/components/attendance/useFaceGuide'

const originalAudio = window.AudioContext
const originalFetch = global.fetch
let sources

beforeEach(() => {
  sources = []
  window.AudioContext = class {
    async resume() {}
    async close() {}
    async decodeAudioData() { return {} }
    createBufferSource() {
      const source = { connect: jest.fn(), start: jest.fn(), stop: jest.fn() }
      sources.push(source)
      return source
    }
  }
  global.fetch = jest.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(1) }))
})

afterEach(() => {
  window.AudioContext = originalAudio
  global.fetch = originalFetch
})

test('consent starts voice even before detection, then plays only the current turn', async () => {
  const { result } = renderHook(useFaceGuide)
  expect(global.fetch).not.toHaveBeenCalled()
  act(() => result.current[1](true))
  const guide = result.current[0]
  guide.play('left')
  guide.cancelCue()
  guide.play('right')
  await waitFor(() => expect(sources).toHaveLength(1))
  expect(sources[0].start).toHaveBeenCalledWith(0, 1.28, expect.any(Number))
  sources[0].onended({ target: sources[0] })
  expect(sources[1].start).toHaveBeenCalledWith(0, 6.4, expect.any(Number))
})

test('muting before download completes silences this session only', async () => {
  const { result } = renderHook(useFaceGuide)
  act(() => result.current[1](true))
  result.current[0].stop()
  await act(async () => {})
  expect(sources).toHaveLength(0)
  act(() => result.current[1](false))
  act(() => result.current[1](true))
  await waitFor(() => expect(sources).toHaveLength(1))
  expect(sources[0].start).toHaveBeenCalledWith(0, 1.28, expect.any(Number))
})
