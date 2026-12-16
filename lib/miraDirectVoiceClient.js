import { readMiraEvents } from './miraStream'
import { shortMiraVoiceReply } from './miraDirectVoice'
import { miraVoiceAuthHeaders } from './miraVoiceReady'
import { liveDesktopRoute } from './miraLiveDesktop'
import { miraDesktopIntent } from './miraDesktopIntent'
import { isMiraViewRetry } from './miraExecutionRouting'

// Execute only the accepted transcript, never model-authored tool parameters.
export async function generateMiraDirectVoice({ config, messages, turn, signal, onText, onLanguage, onTokens, onClose, execute, getCameraContext }) {
  const headers = { ...miraVoiceAuthHeaders(), 'Content-Type': 'application/json' }
  let conversation = messages
  const latest = messages.at(-1)
  const speakReceipt = result => {
    const speech = shortMiraVoiceReply(result.speech)
    if (speech) onText(speech)
    return speech
  }
  const desktopAvailable = typeof window !== 'undefined' && typeof window.electronAPI?.prepareComputerTask === 'function'
  const direct = config.liveDesktopTurns === true && desktopAvailable && typeof window.electronAPI.computerTask === 'function' &&
    ['darwin', 'win32', 'linux'].includes(window.platform) && latest?.role === 'user' && liveDesktopRoute(latest.content)
  const toolResult = (call, result) => [...messages, { role: 'assistant', content: '', tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 10000) }]
  // One authenticated chat request replaces the routing + redemption pair.
  // Never retry an interrupted handoff via another path: input may have landed.
  if (direct) {
    signal.throwIfAborted()
    const result = await execute('ask_mira', { directDesktop: true })
    signal.throwIfAborted()
    if (result.silentDesktop) return ''
    if (result.authoritative) return speakReceipt(result)
    conversation = toolResult({ id: 'desktop_' + turn, type: 'function', function: { name: 'ask_mira', arguments: '{}' } }, result)
  }
  for (let step = direct ? 1 : 0; step < 2; step++) {
    const response = await fetch('/api/ai/mira-voice/reply', { method: 'POST',
      headers,
      body: JSON.stringify({ bridgeCredential: config.bridgeCredential, messages: conversation, turn, cameraContext: getCameraContext?.(),
        desktopAvailable }), signal })
    if (!response.ok) { const error = new Error((await response.json()).message || 'Voice reply unavailable.'); error.status = response.status; throw error }
    onLanguage?.(response.headers.get('X-Mira-Language') || config.language)
    const balance = response.headers.get('X-Mira-Balance')
    if (balance) { try { onTokens?.(JSON.parse(balance)) } catch { /* A balance hint must not interrupt speech. */ } }
    const requireExecutor = !step && desktopAvailable && latest?.role === 'user' &&
      !/\b(?:camera|webcam|selfie)\b|कैमरा|सेल्फी/iu.test(latest.content) &&
      (miraDesktopIntent(latest.content) || isMiraViewRetry(latest.content) && miraDesktopIntent(messages.slice(0, -1).findLast(m => m.role === 'user')?.content))
    let text = '', finished = false
    const calls = new Map()
    await readMiraEvents(response.body, event => {
      signal.throwIfAborted()
      const choice = event.choices?.[0]
      if (!choice) return
      for (const part of choice.delta?.tool_calls || []) {
        const call = calls.get(part.index) || { id: '', type: 'function', function: { name: '', arguments: '' } }
        if (part.id) call.id = part.id
        call.function.name += part.function?.name || ''
        call.function.arguments += part.function?.arguments || ''
        calls.set(part.index, call)
      }
      if (choice.delta?.content && !calls.size) { text = shortMiraVoiceReply(text + choice.delta.content); if (!requireExecutor) onText(text) }
      if (['stop', 'tool_calls'].includes(choice.finish_reason)) finished = true
    })
    if (!finished) throw new Error('Voice reply interrupted.')
    if (!calls.size && requireExecutor) {
      signal.throwIfAborted()
      const result = await execute('ask_mira')
      signal.throwIfAborted()
      if (result.silentDesktop) return ''
      return speakReceipt(result)
    }
    if (!calls.size) return text
    if (step || calls.size !== 1) throw new Error('Mira could not safely complete this voice request.')
    const call = [...calls.values()][0]
    // A model may attach a short farewell to its semantic close decision. It
    // must still close/release the microphone, not throw and remain listening.
    if (call.function.name === 'close_mira') { onClose?.(); return '' }
    if (text.trim() && !requireExecutor) throw new Error('Mira could not safely complete this voice request.')
    if (call.function.name === 'skip_turn') return ''
    if (!['ask_mira', 'search_internet', 'view_camera', 'close_camera'].includes(call.function.name)) throw new Error('Unsupported voice action.')
    const result = await execute(call.function.name)
    signal.throwIfAborted()
    if (call.function.name === 'ask_mira' && result?.silentDesktop) return ''
    if (call.function.name === 'ask_mira' && result?.authoritative) return speakReceipt(result)
    conversation = toolResult(call, result)
  }
  throw new Error('Voice reply incomplete.')
}
