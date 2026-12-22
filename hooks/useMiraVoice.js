'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { startMiraConversationRecognition } from '@/lib/miraConversationRecognition'
import { prewarmMiraVoice, miraVoiceAuthHeaders } from '@/lib/miraVoiceReady'
import { createMiraSpeechPlayback } from '@/lib/miraSpeechPlayback'
import { createMiraStreamingSpeech } from '@/lib/miraStreamingSpeech'
import { createMiraVoiceEchoGuard } from '@/lib/miraVoiceEcho'
import { isMiraPlaybackEcho } from '@/lib/miraEchoGuard'
import { resolveMiraSpokenLanguage } from '@/lib/miraLanguage'
import { naturalMiraSpeech, miraSpeechSummary } from '@/lib/miraSpokenReply'
import { miraVoiceTranscript } from '@/lib/miraMessageDisplay'
import { compactMiraVoiceHistory, shortMiraVoiceReply } from '@/lib/miraDirectVoice'
import { generateMiraDirectVoice } from '@/lib/miraDirectVoiceClient'
import { miraOrbVoiceState, publishMiraOrbState } from '@/lib/miraOrbState'
import { publishMiraRobotFeedback } from '@/lib/miraRobotState'
import { liveDesktopRoute, desktopSpeechIntent, createDesktopHold, wantsDesktopAnswer } from '@/lib/miraLiveDesktop'

export const speechText = naturalMiraSpeech
export { prewarmMiraVoice }
export default function useMiraVoice({ open, sendMessage, recordVoiceMessage, onDismiss, onTokens, interruptResponse, camera, history = [] }) {
  const [state, setState] = useState('idle'), [error, setError] = useState(''), [transcript, setTranscript] = useState(''), [captions, setCaptions] = useState([])
  const current = useRef({}), session = useRef(null)
  current.current = { open, sendMessage, recordVoiceMessage, onDismiss, onTokens, interruptResponse, camera, history }
  useEffect(() => { publishMiraOrbState('voice', miraOrbVoiceState(state)) }, [state])
  useEffect(() => { if (error) publishMiraRobotFeedback('error') }, [error])
  useEffect(() => () => publishMiraOrbState('voice', 'breathing'), [])
  const level = useCallback(() => Math.max(session.current?.engine?.getLevel?.() || 0, session.current?.playback?.getLevel?.() || 0), [])
  const stop = useCallback(() => {
    const run = session.current
    session.current = null
    clearTimeout(run?.startupTimer)
    run?.abort.abort(); run?.turnAbort?.abort(); run?.engine?.stop(); run?.playback?.close()
    if (run) current.current.camera?.stop()
    if (run) {
      current.current.interruptResponse?.()
      current.current.recordVoiceMessage?.({ source: 'complete', messages: run.captions, target: run.target })
    }
    setState('idle'); setTranscript('')
  }, [])
  useEffect(() => { if (!open) stop() }, [open, stop])
  useEffect(() => stop, [stop])
  const start = useCallback(async () => {
    if (session.current || !current.current.open) return
    const run = { abort: new AbortController(), generation: 0, turn: 0, captions: [], history: compactMiraVoiceHistory(current.current.history), echo: createMiraVoiceEchoGuard(), startedAt: Date.now(), target: current.current.recordVoiceMessage?.({ source: 'start' }) }
    session.current = run
    setState('loading'); setError(''); setCaptions([])
    const live = () => session.current === run && current.current.open
    const isEcho = text => run.echo.reject(text, Date.now()) || ((run.speaking || Date.now() < (run.echoUntil || 0)) && isMiraPlaybackEcho(text, run.reply || ''))
    const publish = () => { if (live()) setCaptions(run.captions.map((m, i) => ({ id: `voice-${i}`, role: m.source === 'user' ? 'user' : 'assistant', content: m.source === 'user' ? m.message : miraVoiceTranscript(m.message).replace(/\[[a-z]*$/i, ''), streaming: m.streaming, timestamp: m.timestamp }))) }
    const authorize = async () => {
      const r = await fetch('/api/ai/mira-voice/session', { method: 'POST', headers: miraVoiceAuthHeaders(), signal: AbortSignal.any([run.abort.signal, AbortSignal.timeout(10000)]) })
      const config = await r.json()
      if (!r.ok) { const failure = new Error(config.message || 'Voice unavailable.'); failure.status = r.status; throw failure }
      run.config = config; run.renewAt = Date.now() + Math.min(config.renewAfterMs || 540000, 540000)
      if (live()) current.current.onTokens?.({ tokensUsed: config.tokensUsed, tokenLimit: config.tokenLimit, unlimited: config.unlimited, tokensRemaining: config.tokensRemaining, talioUsage: config.talioUsage, period: config.period })
    }
    const interrupt = () => {
      run.desktopQueue = []
      run.desktop = false
      if (run.pendingMessages) {
        run.history = compactMiraVoiceHistory([...run.pendingMessages, ...(run.pendingReply ? [{ role: 'assistant', content: run.pendingReply }] : [])])
        run.pendingMessages = null; run.pendingReply = ''
      }
      run.generation++; run.turnAbort?.abort(); run.playback?.cancel()
      current.current.interruptResponse?.()
      run.locked = false; run.speaking = false; run.echo.mode('listening', Date.now())
      if (live()) setState('listening')
    }
    try {
      run.playback = createMiraSpeechPlayback({ getPreferences: () => ({ voiceId: run.config?.voiceId, language: run.config?.language }) })
      const authorization = authorize()
      const engineReady = startMiraConversationRecognition({ signal: run.abort.signal,
        onError: err => { if (live()) { stop(); setError(err.message) } },
        onPartial: text => {
          if (!live() || !text?.trim() || isEcho(text)) return
          publishMiraRobotFeedback('awake')
          // Partial ASR can be our own speaker audio before echo matching has
          // enough words. Only a committed, echo-filtered utterance interrupts.
          const prepare = window.electronAPI?.prepareComputerTask
          if (run.desktop && ['stop', 'correct'].includes(desktopSpeechIntent(text))) run.hold?.pause()
          const route = prepare && run.config && !run.locked && text.length <= 240 && liveDesktopRoute(text)
          if (route && (Date.now() >= (run.nextWarm || 0) || (route.needsScreen && !run.warmedPlanner))) {
            if (Date.now() >= (run.nextWarm || 0)) run.nextWarm = Date.now() + 4000
            run.warmedPlanner = route.needsScreen
            // No transcript crosses IPC. The final authenticated turn alone can act.
            void (route.needsScreen ? prepare(true) : prepare()).catch(() => {})
          }
          setTranscript(text)
        },
        onResult: async function receive(result, chain = {}) {
          const text = result?.text?.trim()
          if (!live() || !text || !/[\p{L}\p{N}]/u.test(text) || text.length > 3000 || isEcho(text)) return
          if (run.locked && text === run.userText && !run.desktopQueue?.length) return
          publishMiraRobotFeedback('awake')
          if (run.locked && run.desktop) {
            const intent = desktopSpeechIntent(text)
            if (intent === 'stop') {
              interrupt()
              setTranscript('')
              return
            }
            if (intent === 'append') {
              run.hold?.clear()
              run.desktopQueue ||= []
              if (run.desktopQueue.at(-1)?.text === text) return
              if (run.desktopQueue.length >= 3) {
                interrupt()
                setError('Too many pending steps. I stopped before running the rest.')
                return
              }
              run.desktopQueue.push({ text, at: Date.now() })
              setTranscript('')
              return
            }
          }
          if (run.locked) interrupt()
          const generation = ++run.generation, turn = ++run.turn
          const valid = () => live() && generation === run.generation
          run.locked = true; run.userText = text
          run.reply = ''
          run.turnAbort = new AbortController()
          const signal = AbortSignal.any([run.abort.signal, run.turnAbort.signal])
          run.desktop = Boolean(chain.target || (window.electronAPI?.computerTask && liveDesktopRoute(text)))
          const hold = run.hold = createDesktopHold(signal, () => {
            if (valid()) { interrupt(); setError('I paused for a correction and stopped. Please repeat the next step.') }
          })
          const user = { source: 'user', message: text, timestamp: new Date() }
          run.captions.push(user); publish(); setTranscript(''); setError('')
          setState('thinking')
          const messages = [...compactMiraVoiceHistory(run.history), { role: 'user', content: text }]
          run.pendingMessages = messages; run.pendingReply = ''
          let assistant, reply = '', receipt = '', canContinue = false
          try {
            await authorization
            if (Date.now() >= run.renewAt) await authorize()
            signal.throwIfAborted()
            run.config.language = resolveMiraSpokenLanguage(text, run.config.language)
            const speech = createMiraStreamingSpeech({ live: valid, clean: naturalMiraSpeech,
              prepare: run.playback.prepare,
              speak: async (spoken, prepared) => {
                if (!valid()) return
                run.echo.remember(spoken)
                run.reply = `${run.reply} ${spoken}`.slice(-3000)
                return run.playback.speak(spoken, () => { if (valid()) { run.speaking = true; run.echo.mode('speaking', Date.now()); setState('speaking') } }, prepared)
              },
            })
            reply = await generateMiraDirectVoice({ config: run.config, messages, turn, signal,
              getCameraContext: () => current.current.camera?.getContext?.(),
              onClose: () => { if (valid()) { stop(); current.current.onDismiss?.() } },
              onTokens: balance => { if (valid()) current.current.onTokens?.(balance) },
              onLanguage: language => { run.config.language = language },
              onText: content => {
                if (!valid()) return
                run.pendingReply = content
                if (!assistant) { assistant = { source: 'ai', message: '', timestamp: new Date(), streaming: true, persisted: Boolean(user.persisted) }; run.captions.push(assistant) }
                assistant.message = content; publish(); speech.update(content)
              },
              execute: async (name, { directDesktop = false } = {}) => {
                if (!valid()) throw new DOMException('Cancelled', 'AbortError')
                if (name === 'view_camera') { return current.current.camera?.inspect({ signal, question: text }) || { unavailable: 'Camera preview is unavailable.' } }
                if (name === 'close_camera') { current.current.camera?.stop(); return { success: true, message: 'Camera stopped.' } }
                setState(name === 'search_internet' ? 'searching' : 'working')
                if (name === 'search_internet') {
                  const response = await fetch('/api/ai/mira-agent/search', { method: 'POST', headers: { ...miraVoiceAuthHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ bridgeCredential: run.config.bridgeCredential, turn, message: text, conversationHistory: run.history.slice(-6).map(m => ({ role: m.role, content: m.content.slice(0, 1200) })) }), signal })
                  const result = await response.json()
                  return response.ok ? result : { unavailable: result.message || 'Lookup failed; do not claim verification.' }
                }
                // A correction can arrive before the previous session has
                // released its native helper. Never race that cleanup.
                if (run.desktopWork) await run.desktopWork.catch(() => {})
                signal.throwIfAborted()
                let outcome, finalSpeech, actionType, failure, mixed = false
                const work = run.desktopWork = Promise.resolve(current.current.sendMessage(text, { inputMode: 'voice', voiceTool: true, voiceChain: chain,
                  voiceHandoff: { bridgeCredential: run.config.bridgeCredential, turn, ...(directDesktop ? { directDesktop: true } : {}) },
                  voiceHistory: run.history, onSpeech: value => { finalSpeech = value },
                  // Only this turn's queued chat response owns both captions.
                  // A plain data answer need not have an action receipt.
                  onChatQueued: () => {
                    user.persisted = true
                    if (assistant) assistant.persisted = true
                  },
                  onVoiceError: (message, status) => { failure = Object.assign(new Error(message || 'Voice request failed.'), { status }) },
                  onDesktopStart: () => { if (valid()) run.desktop = true },
                  beforeDesktopInput: hold.pending,
                  onActionResult: (value, type) => {
                    actionType = type
                    if (type !== 'desktop_task') mixed = true
                    outcome = value && { success: value.success, uncertain: value.uncertain, message: value.message }
                    canContinue = type === 'desktop_task' && value?.success === true && value.verified === true && !value.uncertain
                  },
                }))
                let result
                try { result = await work } finally { if (run.desktopWork === work) run.desktopWork = null }
                signal.throwIfAborted()
                if (failure) throw failure
                if (!result && !outcome && !finalSpeech && directDesktop) throw new Error('I could not confirm the desktop request. Please check the screen.')
                if (hold.pending()) await hold.pending()
                signal.throwIfAborted()
                if (!mixed && actionType === 'desktop_task' && canContinue && !wantsDesktopAnswer(text)) {
                  receipt = outcome.message || result || ''
                  return { silentDesktop: true }
                }
                run.desktop = false
                return { speech: finalSpeech || miraSpeechSummary(result || 'The action did not return a confirmed result.'), actionOutcome: outcome,
                  authoritative: Boolean(finalSpeech && actionType !== 'search_internet' || outcome?.success === false) }
              },
            })
            if (!valid()) return
            reply = shortMiraVoiceReply(reply)
            if (assistant) {
              assistant.message = reply
              assistant.streaming = false
              publish()
            }
            run.history = compactMiraVoiceHistory([...messages, ...(reply || receipt ? [{ role: 'assistant', content: reply || receipt }] : [])])
            run.pendingMessages = null; run.pendingReply = ''
            if (reply) await speech.finish(reply)
          } catch (err) {
            canContinue = false
            if (valid() && err.name !== 'AbortError') {
              run.playback.cancel()
              setError(err.message || 'Voice interrupted. The transcript is still available.')
              if ([401, 403, 429].includes(err.status)) { stop(); return }
            }
          } finally {
            hold.clear()
            if (assistant) assistant.streaming = false
            if (valid()) {
              run.desktop = false; run.locked = false
              if (run.speaking) run.echoUntil = Date.now() + 1800
              run.speaking = false; run.echo.mode('listening', Date.now()); setState('listening'); publish()
              const next = run.desktopQueue?.shift()
              // Visual planning may take longer than 15s. Retain explicit
              // follow-ups within this same live chain, still bounded and
              // cancelled on stop, chat switch, failed or uncertain result.
              if (next && canContinue && Date.now() - next.at < 60000) await receive(next, chain)
              else if (next) {
                run.desktopQueue = []
                setError('I skipped the queued steps because the previous result was unconfirmed or the instructions expired.')
              }
            }
          }
        },
      }).then(engine => {
        if (!live()) { engine.stop(); return null }
        run.engine = engine
        // Recognition is ready for speech now. The first transcript already
        // awaits authorization above; never send it to the model before then.
        if (!run.locked) setState('listening')
        return engine
      })
      await Promise.race([Promise.all([engineReady, authorization]), new Promise((_, reject) => {
        // First-use OS permission prompts and the 15s Scribe handshake share
        // this deadline. A warm connection never waits for this timer.
        run.startupTimer = setTimeout(() => reject(new Error('Voice is taking too long. You can type now or retry the microphone.')), 30000)
      })])
      clearTimeout(run.startupTimer)
      if (!live()) return
      if (!run.locked) setState('listening')
    } catch (err) {
      // User cancellation already invalidates the run. An AbortError here
      // instead means a timed-out token fetch or an interrupted microphone.
      if (live()) {
        stop()
        setError(['AbortError', 'TimeoutError'].includes(err.name) ? 'Voice setup was interrupted or timed out. Please retry the microphone.'
          : err.name === 'NotAllowedError' ? 'Microphone access was denied. Allow microphone access for Talio, then retry.'
          : err.message || 'Could not start voice.')
      }
    }
  }, [stop])
  return { state, stream: null, level, transcript, captions, error, start, stop, startedAt: session.current?.startedAt, active: state !== 'idle' }
}
