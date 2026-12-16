import React from 'react'
import { renderHook, act } from '@testing-library/react'
import { MiraChatProvider, useMiraChat } from '@/contexts/MiraChatContext'
import useMiraVoice from '@/hooks/useMiraVoice'
import { startMiraConversationRecognition } from '@/lib/miraConversationRecognition'
import { createMiraSpeechPlayback } from '@/lib/miraSpeechPlayback'
import { decideDesktopRoute } from '../../desktop-app/src/miraDecision'

jest.mock('@/lib/miraConversationRecognition', () => ({ startMiraConversationRecognition: jest.fn() }))
jest.mock('@/lib/miraSpeechPlayback', () => ({ createMiraSpeechPlayback: jest.fn() }))
jest.mock('@/lib/miraClientContext', () => ({ getMiraClientContext: () => ({ desktopComputerAvailable: true }) }))

const wrapper = ({ children }) => <MiraChatProvider>{children}</MiraChatProvider>
const original = { fetch: global.fetch, api: window.electronAPI, platform: window.platform }
afterEach(() => { global.fetch = original.fetch; window.electronAPI = original.api; window.platform = original.platform })

// Real recognition callbacks -> voice client -> React chat provider -> desktop
// loop. Substitute only device I/O, speech service and HTTP boundaries.
function setup({ afterDispatch } = {}) {
  const turns = [], operations = []
  let mic, release
  const gate = new Promise(resolve => { release = resolve })
  const playback = { close: jest.fn(), cancel: jest.fn(), prepare: jest.fn(), speak: jest.fn() }
  startMiraConversationRecognition.mockImplementation(async callbacks => { mic = callbacks; return { stop() {} } })
  createMiraSpeechPlayback.mockReturnValue(playback)
  const json = data => ({ ok: true, json: async () => data })
  global.fetch = jest.fn(async (url, options) => {
    if (url === '/api/ai/mira-voice/session') return json({ liveDesktopTurns: true, language: 'en', bridgeCredential: 'test-session' })
    if (url.startsWith('/api/ai/mira-chat/sessions')) return json({ success: true, session: { _id: 'fixture' } })
    if (url !== '/api/ai/mira-chat') throw new Error('Unexpected voice or model request ' + url)
    const body = JSON.parse(options.body)
    turns.push(body)
    const action = { type: 'desktop_task', goal: body.message }
    return json({ success: true, response: { action, message: '', taskBank: { tasks: [{ id: 'step' + turns.length, action, status: 'pending', request: body.message }] } } })
  })
  window.platform = 'darwin'
  window.electronAPI = { prepareComputerTask: jest.fn(async () => ({})), computerTask: async input => {
    operations.push(input.operation)
    if (input.operation === 'begin') {
      await gate
      return { success: true, sessionId: 'local', decision: decideDesktopRoute(input.goal) }
    }
    if (input.operation === 'fast') {
      await afterDispatch
      return { success: true, done: true, verified: true, message: 'Application focused.' }
    }
    if (input.operation === 'cancel') return { success: true }
    throw new Error('Unexpected operation')
  } }
  const { result } = renderHook(() => {
    const chat = useMiraChat()
    const voice = useMiraVoice({ ...chat, open: true })
    return { voice, chat }
  }, { wrapper })
  return { result, operations, turns, release, playback, commit: text => mic.onResult({ text }), partial: text => mic.onPartial(text) }
}

test('two committed desktop turns process in order without voice generation or losing either chat receipt', async () => {
  const t = setup()
  let running
  await act(async () => t.result.current.voice.start())
  await act(async () => { running = t.commit('Open Calculator') })
  expect(t.operations).toEqual(['begin'])
  await act(async () => t.commit('Open Notes'))
  expect(t.turns).toHaveLength(1)
  await act(async () => { t.release(); await running })
  expect(t.operations).toEqual(['begin', 'fast', 'cancel', 'begin', 'fast', 'cancel'])
  expect(t.turns.map(turn => turn.voiceHandoff.turn)).toEqual([1, 2])
  expect(t.turns.every(turn => turn.voiceHandoff.directDesktop)).toBe(true)
  expect(t.turns[1].conversationHistory.at(-1).content).toContain('Application focused.')
  expect(t.turns[1].taskBank.tasks[0]).toMatchObject({ request: 'Open Calculator', status: 'completed' })
  expect(t.result.current.chat.messages.map(m => m.content)).toEqual(['Open Calculator', 'Application focused.', 'Open Notes', 'Application focused.'])
  expect(t.playback.prepare).not.toHaveBeenCalled()
  expect(t.playback.speak).not.toHaveBeenCalled()
  expect(t.result.current.voice.state).toBe('listening')
  expect(t.result.current.voice.error).toBe('')
  expect(fetch.mock.calls.filter(([url]) => url.includes('voice/reply'))).toHaveLength(0)
})

test('a partial stop arriving during permission preflight withholds fast input; confirmed stop releases the session', async () => {
  const t = setup()
  let running
  await act(async () => t.result.current.voice.start())
  await act(async () => { running = t.commit('Open Notes') })
  await act(async () => { t.partial('stop'); t.release() })
  expect(t.operations).toEqual(['begin'])
  await act(async () => { await t.commit('Stop.'); await running })
  expect(t.operations).toEqual(['begin', 'cancel'])
  expect(t.turns).toHaveLength(1)
  expect(t.result.current.voice.state).toBe('listening')
})

test('switching to a fresh chat during permission setup cannot execute old voice work in it', async () => {
  const t = setup()
  let running
  await act(async () => t.result.current.voice.start())
  await act(async () => { running = t.commit('Open Notes') })
  await act(async () => t.commit('Open Calculator'))
  await act(async () => { t.result.current.chat.startNewChat(); t.release(); await running })
  expect(t.operations).toEqual(['begin', 'cancel'])
  expect(t.turns).toHaveLength(1)
  expect(t.result.current.chat.messages).toEqual([])
  expect(t.playback.speak).not.toHaveBeenCalled()
})

test('stopping after dispatch records uncertainty once and cannot replay or drain follow-ups', async () => {
  let finish, running
  const t = setup({ afterDispatch: new Promise(resolve => { finish = resolve }) })
  await act(async () => t.result.current.voice.start())
  await act(async () => { running = t.commit('Open Notes'); t.release() })
  expect(t.operations).toEqual(['begin', 'fast'])
  await act(async () => t.commit('Open Calculator'))
  await act(async () => { await t.commit('Now stop'); finish(); await running })
  expect(t.operations).toEqual(['begin', 'fast', 'cancel'])
  expect(t.result.current.chat.messages.at(-1).data.taskBank.tasks[0]).toMatchObject({ status: 'blocked', uncertain: true })
  expect(t.playback.speak).not.toHaveBeenCalled()
})

test('a lost final transcript after a possible stop cannot release the held action', async () => {
  jest.useFakeTimers()
  try {
    const t = setup()
    let running
    await act(async () => t.result.current.voice.start())
    await act(async () => { running = t.commit('Open Calculator') })
    await act(async () => { t.partial('no wait'); t.release() })
    await act(async () => { jest.advanceTimersByTime(4100); await running })
    expect(t.operations).toEqual(['begin', 'cancel'])
    expect(t.result.current.voice.error).toMatch(/correction/)
  } finally { jest.useRealTimers() }
})
