import { waitFor } from '@testing-library/react'
import { startMiraConversationRecognition } from '@/lib/miraConversationRecognition'

let socket, processor, track, context, highpass
beforeEach(() => {
  localStorage.setItem('token', 'test-session')
  socket = null
  track = { stop: jest.fn(), addEventListener: jest.fn() }
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: jest.fn().mockResolvedValue({ getTracks: () => [track], getAudioTracks: () => [track] }) } })
  window.AudioContext = function () {
    highpass = { connect: jest.fn(), disconnect: jest.fn(), frequency: { value: 0 }, Q: { value: 0 } }
    context = { sampleRate: 16000, state: 'running', resume: async () => {}, close: jest.fn().mockResolvedValue(), audioWorklet: { addModule: jest.fn(async () => {}) }, createMediaStreamSource: () => ({ connect: jest.fn(), disconnect: jest.fn() }) }
    context.createBiquadFilter = () => highpass
    return context
  }
  window.AudioWorkletNode = function () { processor = { port: { close: jest.fn() }, connect: jest.fn(), disconnect: jest.fn() }; return processor }
  window.WebSocket = class {
    static OPEN = 1
    constructor(url) { this.url = url; this.readyState = 1; this.bufferedAmount = 0; this.close = jest.fn(); this.send = jest.fn(); socket = this }
  }
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ token: 'single-use-test' }) })
})
test('auto-detects language and forwards Hindi and English transcripts without duplicates', async () => {
  const onResult = jest.fn(), onPartial = jest.fn()
  const pending = startMiraConversationRecognition({ onResult, onPartial, onError: jest.fn() })
  await waitFor(() => expect(socket).not.toBeNull())
  expect(new URL(socket.url).searchParams.has('language_code')).toBe(false)
  expect(new URL(socket.url).searchParams.get('vad_silence_threshold_secs')).toBe('0.3')
  processor.port.onmessage({ data: new Float32Array([0.25]) })
  expect(socket.send).not.toHaveBeenCalled()
  socket.onmessage({ data: JSON.stringify({ message_type: 'session_started' }) })
  const engine = await pending
  expect(socket.send).toHaveBeenCalledTimes(1)
  expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false }, video: false })
  expect(new URL(socket.url).searchParams.get('filter_background_audio')).toBe('true')
  expect(highpass).toMatchObject({ type: 'highpass', frequency: { value: 80 } })
  socket.onmessage({ data: JSON.stringify({ message_type: 'partial_transcript', text: 'मेरी' }) })
  socket.onmessage({ data: JSON.stringify({ message_type: 'committed_transcript', text: 'मेरी attendance बताओ' }) })
  socket.onmessage({ data: JSON.stringify({ message_type: 'committed_transcript_with_timestamps', text: 'मेरी attendance बताओ' }) })
  expect(onPartial).toHaveBeenCalledWith('मेरी')
  expect(onResult).toHaveBeenCalledTimes(1)
  expect(onResult).toHaveBeenCalledWith({ text: 'मेरी attendance बताओ' })
  processor.port.onmessage({ data: new Float32Array([0, 0.5, -0.5]) })
  expect(JSON.parse(socket.send.mock.calls[0][0])).toMatchObject({ message_type: 'input_audio_chunk', sample_rate: 16000 })
  engine.stop()
  expect(track.stop).toHaveBeenCalled()
  expect(socket.close).toHaveBeenCalled()
  expect(context.close).toHaveBeenCalled()
  expect(highpass.disconnect).toHaveBeenCalled()
})

test('handshakes during worklet loading but reports ready only once capture is usable', async () => {
  let finishWorklet, ready = false
  const OriginalContext = window.AudioContext
  window.AudioContext = function () {
    const value = new OriginalContext()
    value.audioWorklet.addModule = () => new Promise(resolve => { finishWorklet = resolve })
    return value
  }
  const pending = startMiraConversationRecognition({}).then(engine => { ready = true; return engine })
  await waitFor(() => expect(socket).not.toBeNull())
  socket.onmessage({ data: JSON.stringify({ message_type: 'session_started' }) })
  await Promise.resolve()
  expect(ready).toBe(false)
  expect(socket.send).not.toHaveBeenCalled()
  finishWorklet()
  ;(await pending).stop()
})

test('retains an access denial instead of labelling it a multilingual recognition failure', async () => {
  fetch.mockResolvedValue({ ok: false, status: 403, json: async () => ({ message: 'Mira is disabled for this account.' }) })
  await expect(startMiraConversationRecognition({})).rejects.toThrow('Mira is disabled for this account.')
  expect(track.stop).toHaveBeenCalled()
  expect(socket).toBeNull()
})

test('a microphone lost during socket startup releases capture and reports the disconnect', async () => {
  const onError = jest.fn()
  const pending = startMiraConversationRecognition({ onError })
  await waitFor(() => expect(socket).not.toBeNull())
  const [, ended] = track.addEventListener.mock.calls.find(([name]) => name === 'ended')
  ended()
  await expect(pending).rejects.toHaveProperty('name', 'AbortError')
  expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Microphone disconnected') }))
  expect(socket.close).toHaveBeenCalledTimes(1)
  expect(track.stop).toHaveBeenCalledTimes(1)
})

test('cookie-only sessions can request recognition without an empty bearer overriding the cookie', async () => {
  localStorage.clear()
  document.cookie = 'not_token=wrong'
  try {
    const pending = startMiraConversationRecognition({})
    await waitFor(() => expect(socket).not.toBeNull())
    expect(fetch.mock.calls[0][1].headers).toEqual({})
    socket.onmessage({ data: JSON.stringify({ message_type: 'session_started' }) })
    ;(await pending).stop()
  } finally { document.cookie = 'not_token=; max-age=0' }
})
test('permission resolving after cancellation releases the microphone without connecting', async () => {
  let resolve
  navigator.mediaDevices.getUserMedia.mockImplementation(() => new Promise(done => { resolve = done }))
  const abort = new AbortController()
  const pending = startMiraConversationRecognition({ signal: abort.signal })
  await waitFor(() => expect(resolve).toBeDefined())
  expect(context.audioWorklet.addModule).toHaveBeenCalledWith('/audio/mira-capture-worklet.js')
  expect(fetch).toHaveBeenCalled()
  abort.abort()
  resolve({ getTracks: () => [track] })
  await expect(pending).rejects.toHaveProperty('name', 'AbortError')
  expect(track.stop).toHaveBeenCalled()
  expect(socket).toBeNull()
})

test('voice streams and cleans up in runtimes without audioWorklet', async () => {
  const OriginalContext = window.AudioContext
  window.AudioContext = function () {
    const value = new OriginalContext()
    delete value.audioWorklet
    value.createScriptProcessor = jest.fn(() => {
      processor = { connect: jest.fn(), disconnect: jest.fn() }
      return processor
    })
    return value
  }
  const pending = startMiraConversationRecognition({ onResult: jest.fn(), onError: jest.fn() })
  await waitFor(() => expect(socket).not.toBeNull())
  socket.onmessage({ data: JSON.stringify({ message_type: 'session_started' }) })
  const engine = await pending
  const output = new Float32Array([1, 1])
  processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array([.1, -.1]) }, outputBuffer: { getChannelData: () => output } })
  expect(JSON.parse(socket.send.mock.calls[0][0])).toMatchObject({ message_type: 'input_audio_chunk', sample_rate: 16000 })
  expect([...output]).toEqual([0, 0])
  engine.stop()
  expect(processor.onaudioprocess).toBeNull()
  expect(track.stop).toHaveBeenCalled()
  expect(socket.close).toHaveBeenCalled()
})
