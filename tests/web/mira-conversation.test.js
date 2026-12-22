import { renderHook, act } from '@testing-library/react'
import useMiraVoice, { speechText } from '@/hooks/useMiraVoice'
import { startMiraConversationRecognition } from '@/lib/miraConversationRecognition'
import { createMiraSpeechPlayback } from '@/lib/miraSpeechPlayback'
import { generateMiraDirectVoice } from '@/lib/miraDirectVoiceClient'
jest.mock('@/lib/miraConversationRecognition', () => ({ startMiraConversationRecognition: jest.fn() }))
jest.mock('@/lib/miraSpeechPlayback', () => ({ createMiraSpeechPlayback: jest.fn() }))
jest.mock('@/lib/miraDirectVoiceClient', () => ({ generateMiraDirectVoice: jest.fn() }))
let callbacks, engine, playback
beforeEach(() => {
  jest.clearAllMocks()
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ voiceId: 'selected', language: 'en', bridgeCredential: 'private', renewAfterMs: 540000 }) }))
  engine = { stop: jest.fn(), getLevel: () => .2 }
  startMiraConversationRecognition.mockImplementation(async options => { callbacks = options; return engine })
  playback = { close: jest.fn(), cancel: jest.fn(), getLevel: () => .4, speak: jest.fn(async (_, onStart) => onStart()) }
  createMiraSpeechPlayback.mockReturnValue(playback)
  generateMiraDirectVoice.mockImplementation(async options => { options.onText('[warm][fast] Hello there.'); return '[warm][fast] Hello there.' })
})
afterEach(() => { jest.useRealTimers(); delete global.fetch })

test('a chat-backed spoken answer is not appended twice at disconnect, even without an action', async () => {
  const recordVoiceMessage = jest.fn()
  const sendMessage = jest.fn(async (_, opts) => {
    opts.onSpeech('One open task.')
    opts.onChatQueued()
    return 'One open task.'
  })
  generateMiraDirectVoice.mockImplementationOnce(async ({ execute, onText }) => {
    const { speech } = await execute('ask_mira')
    onText(speech)
    return speech
  })
  const { result } = renderHook(() => useMiraVoice({ open: true, sendMessage, recordVoiceMessage }))
  await act(async () => result.current.start())
  await act(async () => callbacks.onResult({ text: 'Tell me my tasks' }))
  await act(async () => callbacks.onResult({ text: 'Thanks Mira' }))
  act(() => result.current.stop())
  const captions = recordVoiceMessage.mock.calls.at(-1)[0].messages
  expect(captions.filter(m => m.persisted).map(m => m.source)).toEqual(['user', 'ai'])
  expect(captions.filter(m => !m.persisted).map(m => m.source)).toEqual(['user', 'ai'])
})

test('a ready microphone accepts early speech while account setup is pending, without generating before authorization', async () => {
  let grant, starting, firstTurn
  global.fetch.mockImplementation(() => new Promise(resolve => { grant = resolve }))
  const { result } = renderHook(() => useMiraVoice({ open: true }))
  await act(async () => { starting = result.current.start() })
  expect(result.current.state).toBe('listening')
  await act(async () => { firstTurn = callbacks.onResult({ text: 'Hello Mira' }) })
  expect(generateMiraDirectVoice).not.toHaveBeenCalled()
  await act(async () => {
    grant({ ok: true, json: async () => ({ bridgeCredential: 'private', language: 'en' }) })
    await Promise.all([starting, firstTurn])
  })
  expect(generateMiraDirectVoice).toHaveBeenCalledTimes(1)
})

test('an aborted provider startup shows a retry message instead of silently leaving voice', async () => {
  startMiraConversationRecognition.mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))
  const { result } = renderHook(() => useMiraVoice({ open: true }))
  await act(async () => result.current.start())
  expect(result.current.state).toBe('idle')
  expect(result.current.error).toMatch(/retry the microphone/i)
})

test('stays silently connected without a four-second cutoff or unsolicited generation', async () => {
  jest.useFakeTimers()
  const { result } = renderHook(() => useMiraVoice({ open: true }))
  await act(async () => result.current.start())
  act(() => jest.advanceTimersByTime(60000))
  await act(async () => callbacks.onResult({ text: '...' }))
  expect(result.current.state).toBe('listening')
  expect(generateMiraDirectVoice).not.toHaveBeenCalled()
  expect(engine.stop).not.toHaveBeenCalled()
})
test('partial commands may warm once without sending text, starting a task or acting on a correction', async () => {
  const previous = window.electronAPI
  const prepareComputerTask = jest.fn(async () => ({})), computerTask = jest.fn(), sendMessage = jest.fn()
  window.electronAPI = { prepareComputerTask, computerTask }
  try {
    const { result } = renderHook(() => useMiraVoice({ open: true, sendMessage }))
    await act(async () => result.current.start())
    act(() => { callbacks.onPartial('next tab'); callbacks.onPartial('next tab.'); callbacks.onPartial('next tab, no stop') })
    expect(prepareComputerTask.mock.calls).toEqual([[]])
    expect(computerTask).not.toHaveBeenCalled()
    expect(sendMessage).not.toHaveBeenCalled()
    expect(generateMiraDirectVoice).not.toHaveBeenCalled()
  } finally { window.electronAPI = previous }
})
test('shows user and generated transcripts, retains emotion for audio, and uses no chat request for conversation', async () => {
  const sendMessage = jest.fn(), recordVoiceMessage = jest.fn()
  const { result } = renderHook(() => useMiraVoice({ open: true, sendMessage, recordVoiceMessage }))
  await act(async () => result.current.start())
  act(() => callbacks.onPartial('Hello'))
  expect(result.current.transcript).toBe('Hello')
  await act(async () => callbacks.onResult({ text: 'Hello Mira' }))
  expect(result.current.captions.map(m => m.content)).toEqual(['Hello Mira', 'Hello there.'])
  expect(playback.speak.mock.calls[0][0]).toBe('[warm][fast] Hello there.')
  expect(sendMessage).not.toHaveBeenCalled()
  expect(global.fetch.mock.calls.map(([url]) => url)).toEqual(['/api/ai/mira-voice/session'])
  expect(result.current.level()).toBe(.4)
  act(() => result.current.stop())
  expect(result.current.level()).toBe(0)
  expect(recordVoiceMessage.mock.calls.at(-1)[0].messages).toHaveLength(2)
})
test('reuses session context and rolling history between turns, without fetching a profile again', async () => {
  const { result } = renderHook(() => useMiraVoice({ open: true, history: [{ role: 'user', content: 'My project is Talio.' }] }))
  await act(async () => result.current.start())
  await act(async () => callbacks.onResult({ text: 'Hello Mira' }))
  await act(async () => callbacks.onResult({ text: 'What is my project?' }))
  expect(global.fetch).toHaveBeenCalledTimes(1)
  expect(generateMiraDirectVoice.mock.calls[1][0].messages).toEqual([
    { role: 'user', content: 'My project is Talio.' }, { role: 'user', content: 'Hello Mira' },
    { role: 'assistant', content: '[warm][fast] Hello there.' }, { role: 'user', content: 'What is my project?' },
  ])
})
test('only the exact accepted transcript can enter an action and verified failure remains a failure', async () => {
  const sendMessage = jest.fn(async (text, opts) => { opts.onSpeech('Could not open it.'); opts.onActionResult({ success: false, uncertain: true }); return undefined })
  let outcome
  generateMiraDirectVoice.mockImplementation(async options => { outcome = await options.execute('ask_mira'); options.onText('[warm] Could not confirm it opened.'); return '[warm] Could not confirm it opened.' })
  const { result } = renderHook(() => useMiraVoice({ open: true, sendMessage }))
  await act(async () => result.current.start())
  await act(async () => callbacks.onResult({ text: 'Open projects' }))
  expect(sendMessage).toHaveBeenCalledTimes(1)
  expect(sendMessage.mock.calls[0][0]).toBe('Open projects')
  expect(outcome).toMatchObject({ speech: 'Could not open it.', actionOutcome: { success: false, uncertain: true } })
})
test.each(['Mira bye', 'bye Mire', 'Mire close', "Let's end this conversation", 'मीरा बातचीत खत्म करो'])('AI-selected dismissal closes mic and playback: %s', async text => {
  generateMiraDirectVoice.mockImplementation(async options => { options.onClose(); return '' })
  const onDismiss = jest.fn(), sendMessage = jest.fn()
  const { result } = renderHook(() => useMiraVoice({ open: true, onDismiss, sendMessage }))
  await act(async () => result.current.start())
  act(() => callbacks.onPartial('bye'))
  expect(onDismiss).not.toHaveBeenCalled()
  await act(async () => callbacks.onResult({ text }))
  expect(onDismiss).toHaveBeenCalledTimes(1)
  expect(engine.stop).toHaveBeenCalledTimes(1)
  expect(playback.close).toHaveBeenCalledTimes(1)
  expect(generateMiraDirectVoice).toHaveBeenCalledTimes(1)
  expect(sendMessage).not.toHaveBeenCalled()
})
test('partial speech cannot interrupt playback, but committed non-echo speech can', async () => {
  let finishSpeech
  playback.speak.mockImplementation((_, onStart) => { onStart(); return new Promise(resolve => { finishSpeech = resolve }) })
  const { result } = renderHook(() => useMiraVoice({ open: true }))
  await act(async () => result.current.start())
  let speaking
  await act(async () => { speaking = callbacks.onResult({ text: 'Hi Mira' }); await Promise.resolve() })
  const before = playback.cancel.mock.calls.length
  act(() => callbacks.onPartial('hello there'))
  act(() => callbacks.onPartial('different partial from the microphone'))
  expect(playback.cancel).toHaveBeenCalledTimes(before)
  await act(async () => callbacks.onResult({ text: 'Hello there.' }))
  expect(generateMiraDirectVoice).toHaveBeenCalledTimes(1)
  generateMiraDirectVoice.mockResolvedValueOnce('')
  await act(async () => callbacks.onResult({ text: 'Stop, I have another question' }))
  expect(playback.cancel.mock.calls.length).toBeGreaterThan(before)
  await act(async () => { finishSpeech(); await speaking })
})
test('closing aborts generation and prevents late audio or captions', async () => {
  let resolve
  generateMiraDirectVoice.mockImplementation(() => new Promise(done => { resolve = done }))
  const { result, rerender } = renderHook(({ open }) => useMiraVoice({ open }), { initialProps: { open: true } })
  await act(async () => result.current.start())
  let pending
  await act(async () => { pending = callbacks.onResult({ text: 'Hello' }); await Promise.resolve() })
  const signal = generateMiraDirectVoice.mock.calls[0][0].signal
  rerender({ open: false })
  expect(signal.aborted).toBe(true)
  await act(async () => { resolve('Late reply.'); await pending })
  expect(playback.speak).not.toHaveBeenCalled()
  expect(result.current.state).toBe('idle')
})
test('hung startup exits loading and releases late microphone capture once', async () => {
  jest.useFakeTimers()
  let resolveEngine, pending
  startMiraConversationRecognition.mockImplementationOnce(() => new Promise(resolve => { resolveEngine = resolve }))
  const { result } = renderHook(() => useMiraVoice({ open: true }))
  act(() => { pending = result.current.start() })
  await act(async () => { await jest.advanceTimersByTimeAsync(10000) })
  expect(result.current.state).toBe('loading')
  await act(async () => { await jest.advanceTimersByTimeAsync(20000); await pending })
  expect(result.current.state).toBe('idle')
  expect(result.current.error).toMatch(/type now or retry/)
  const late = { stop: jest.fn() }
  await act(async () => { resolveEngine(late) })
  expect(late.stop).toHaveBeenCalledTimes(1)
})
test('closing and restarting does not leak the previous conversation into a different account/session', async () => {
  const { result } = renderHook(() => useMiraVoice({ open: true, history: [] }))
  await act(async () => result.current.start())
  await act(async () => callbacks.onResult({ text: 'Private old question' }))
  act(() => result.current.stop())
  await act(async () => result.current.start())
  expect(result.current.captions).toEqual([])
  await act(async () => callbacks.onResult({ text: 'New question' }))
  expect(generateMiraDirectVoice.mock.calls.at(-1)[0].messages).toEqual([{ role: 'user', content: 'New question' }])
})
test('speech cleans markdown but preserves expressive audio tags', () => {
  expect(speechText('**[warm] Hello**')).toBe('[warm] Hello')
})

function liveDesktop() {
  let finishFirst, gate
  const interruptResponse = jest.fn()
  const sendMessage = jest.fn(async (text, opts) => {
    opts.onDesktopStart()
    gate = opts.beforeDesktopInput
    const result = !finishFirst ? await new Promise(resolve => { finishFirst = resolve })
      : { success: true, verified: true, message: 'Second step complete.' }
    opts.onActionResult(result, 'desktop_task')
    opts.onSpeech(result.message)
    return result.message
  })
  generateMiraDirectVoice.mockImplementation(async options => {
    const tool = await options.execute('ask_mira', { directDesktop: true })
    if (tool.silentDesktop) return ''
    options.onText(tool.speech)
    return tool.speech
  })
  const { result } = renderHook(() => useMiraVoice({ open: true, sendMessage, interruptResponse }))
  return { result, sendMessage, interruptResponse, finish: value => finishFirst(value), pending: () => gate() }
}

test('desktop continuations serialize while listening, remember the receipt, and never start TTS', async () => {
  const voice = liveDesktop()
  let initial
  await act(async () => voice.result.current.start())
  await act(async () => { initial = callbacks.onResult({ text: 'Open Calculator' }) })
  await act(async () => callbacks.onResult({ text: 'Then enter 42' }))
  expect(voice.sendMessage).toHaveBeenCalledTimes(1)
  expect(voice.interruptResponse).not.toHaveBeenCalled()
  await act(async () => { voice.finish({ success: true, verified: true, message: 'Calculator is open.' }); await initial })
  expect(voice.sendMessage.mock.calls.map(([text]) => text)).toEqual(['Open Calculator', 'Then enter 42'])
  const followup = voice.sendMessage.mock.calls[1][1]
  expect(followup.voiceHistory.at(-1)).toEqual({ role: 'assistant', content: 'Calculator is open.' })
  expect(followup.voiceHandoff.turn).toBe(2)
  expect(playback.speak).not.toHaveBeenCalled()
  expect(voice.result.current.state).toBe('listening')
  expect(voice.result.current.captions.every(m => m.role === 'user')).toBe(true)
})

test.each(['stop', 'रुक जाओ'])('partial %s holds the next input; confirmed stop clears the chain without closing voice', async text => {
  const voice = liveDesktop()
  let initial
  await act(async () => voice.result.current.start())
  await act(async () => { initial = callbacks.onResult({ text: 'Open Chrome' }) })
  await act(async () => callbacks.onResult({ text: 'Then open a new tab' }))
  act(() => callbacks.onPartial(text))
  expect(voice.pending()).toBeInstanceOf(Promise)
  expect(voice.interruptResponse).not.toHaveBeenCalled()
  await act(async () => callbacks.onResult({ text }))
  expect(voice.interruptResponse).toHaveBeenCalledTimes(1)
  expect(voice.pending()).toBeNull()
  await act(async () => { voice.finish({ success: true, verified: true }); await initial })
  expect(voice.sendMessage).toHaveBeenCalledTimes(1)
  expect(playback.speak).not.toHaveBeenCalled()
  expect(voice.result.current.state).toBe('listening')
})

test.each([{ success: false, uncertain: true }, { success: true, verified: false }])('unconfirmed result %j cannot dispatch a queued command', async outcome => {
  const voice = liveDesktop()
  let initial
  await act(async () => voice.result.current.start())
  await act(async () => { initial = callbacks.onResult({ text: 'Open Notes' }) })
  await act(async () => callbacks.onResult({ text: 'Then type the title' }))
  await act(async () => { voice.finish({ ...outcome, message: 'Could not verify focus.' }); await initial })
  expect(voice.sendMessage).toHaveBeenCalledTimes(1)
  expect(voice.result.current.error).toMatch(/skipped/)
})

test('desktop readout is still voiced when specifically requested', async () => {
  const voice = liveDesktop()
  let initial
  await act(async () => voice.result.current.start())
  await act(async () => { initial = callbacks.onResult({ text: 'Read the title aloud' }) })
  await act(async () => { voice.finish({ success: true, verified: true, message: 'Index.' }); await initial })
  expect(playback.speak.mock.calls[0][0]).toBe('Index.')
})

test('native preparation can upgrade to a visual planner without passing partial text', async () => {
  const old = window.electronAPI
  const prepare = jest.fn(async () => ({}))
  window.electronAPI = { prepareComputerTask: prepare }
  try {
    const voice = liveDesktop()
    await act(async () => voice.result.current.start())
    act(() => {
      callbacks.onPartial('Open Notes')
      callbacks.onPartial('Open Notes and type')
      callbacks.onPartial('Open Notes and type private text')
    })
    expect(prepare.mock.calls).toEqual([[], [true]])
    expect(voice.sendMessage).not.toHaveBeenCalled()
  } finally { window.electronAPI = old }
})

test('a slow but verified desktop turn keeps a queued instruction beyond the former 15 second cutoff', async () => {
  const voice = liveDesktop()
  let initial
  const start = Date.now()
  const clock = jest.spyOn(Date, 'now').mockReturnValue(start)
  try {
    await act(async () => voice.result.current.start())
    await act(async () => { initial = callbacks.onResult({ text: 'Open Calculator' }) })
    await act(async () => callbacks.onResult({ text: 'Then enter 42' }))
    clock.mockReturnValue(start + 22000)
    await act(async () => { voice.finish({ success: true, verified: true, message: 'Calculator is open.' }); await initial })
    expect(voice.sendMessage.mock.calls.map(([text]) => text)).toEqual(['Open Calculator', 'Then enter 42'])
  } finally { clock.mockRestore() }
})
