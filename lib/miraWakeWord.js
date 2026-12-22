import { primeMiraAudio, confirmMiraAudio, prepareMiraAudioCapture, createMiraAudioCapture } from '@/lib/miraAudioCapture'

// Give the decoder explicit alternatives to forcing similar sounds into "mira".
// Only the exact name can pass the final result check below.
const WAKE_GRAMMAR = JSON.stringify(['mira', 'miracle', 'miriam', 'near', 'mary', 'meeting', 'zero', 'hey', 'bye', '[unk]'])
const isName = word => typeof word === 'string' && word.trim().toLowerCase() === 'mira'

// A final, isolated name at high confidence; no partials or phonetic variants.
export function isMiraWakeResult(result, threshold = 0.97) {
  const words = result?.result
  if (!Array.isArray(words) || words.length !== 1 || !isName(words[0]?.word)) return false
  if (result.text !== undefined && !isName(result.text)) return false
  const mira = words[0]
  if (![mira.start, mira.end].every(Number.isFinite) || mira.start < 0) return false
  const duration = mira.end - mira.start
  // Allow for subtraction rounding at the duration boundaries.
  return Number.isFinite(mira.conf) && mira.conf >= Math.max(0.97, threshold) && mira.conf <= 1 &&
    duration >= 0.2 - 1e-6 && duration <= 1.2 + 1e-6
}

// Partial transcripts have no confidence score and must never activate MIRA.
export function isMiraWakePartial(text) {
  return false
}

// A partial is only a hint to ask Vosk for a FINAL sooner. Count actual PCM
// samples, not timers: a stalled tab or microphone is not trailing silence.
export function createMiraWakeEndpoint(sampleRate) {
  let candidate = false, voiced = 0, quiet = 0, span = 0
  let idle = true, silence = 0
  function reset() {
    candidate = false
    voiced = quiet = span = 0
  }
  return {
    reset,
    partial(text) { candidate = isName(text) },
    advance(samples) {
      let energy = 0
      for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i]
      // Keep a short lead-in, but don't feed the decoder minutes of silence.
      // Only skip nearly silent buffers. Always send the first audible block.
      if (energy <= samples.length * 0.0003 ** 2) {
        silence += samples.length
        if (idle && silence > sampleRate * 0.2) return 'skip'
        if (!idle && silence >= sampleRate * 1.6) {
          idle = true
          silence = 0
          reset()
          return 'restart'
        }
      } else {
        idle = false
        silence = 0
      }
      if (energy > samples.length * 0.004 ** 2) {
        if (voiced) span += quiet
        voiced += samples.length
        span += samples.length
        quiet = 0
        return
      }
      quiet += samples.length
      // Leave faint, noisy, long or ambiguous utterances to native endpointing.
      if (quiet > sampleRate * 0.55) reset()
      if (!candidate || voiced < sampleRate * 0.12 || span > sampleRate * 1.3 || quiet < sampleRate * 0.34) return
      reset()
      return 'finalize'
    },
  }
}

export async function startMiraLocalRecognition({ onResult, onPartial, onError, signal, wakeOnly = false }) {
  // Called only after explicit user consent. No recognition audio leaves this device.
  let stream, model, source, processor, cancelLoad, stopped = false, paused = false
  const context = new (window.AudioContext || window.webkitAudioContext)()
  void primeMiraAudio(context)
  const stop = () => {
    if (stopped) return
    stopped = true
    cancelLoad?.()
    stream?.getTracks().forEach(track => track.stop())
    processor?.close()
    source?.disconnect()
    if (context && context.state !== 'closed') context.close().catch(() => {})
    model?.terminate()
    model?.worker?.terminate()
  }
  signal?.addEventListener('abort', stop, { once: true })
  const check = () => { if (signal?.aborted || stopped) throw new DOMException('Listening cancelled', 'AbortError') }
  try {
    check()
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false })
    if (stopped) stream.getTracks().forEach(track => track.stop())
    check()
    const [vosk, useWorklet] = await Promise.all([
      import('vosk-browser'),
      prepareMiraAudioCapture(context),
      confirmMiraAudio(context, signal),
    ])
    check()
    model = new vosk.Model('/models/mira-vosk-en-0.15.tar.gz', -1)
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Local speech model load timed out. Try again.')), 90000)
      cancelLoad = () => { clearTimeout(timeout); reject(new DOMException('Listening cancelled', 'AbortError')) }
      model.on('load', event => { clearTimeout(timeout); event.result ? resolve() : reject(new Error('Unable to load local speech model.')) })
      model.on('error', event => { clearTimeout(timeout); reject(new Error(event.error || 'Local recognition failed.')) })
    })
    check()
    const endpoint = wakeOnly ? createMiraWakeEndpoint(context.sampleRate) : null
    const fail = event => { if (!stopped) { stop(); onError(new Error(event.error || 'Local recognition stopped.')) } }
    model.on('error', fail)
    const createRecognizer = () => {
      const reader = new model.KaldiRecognizer(context.sampleRate, wakeOnly ? WAKE_GRAMMAR : undefined)
      reader.on('error', fail)
      reader.setWords(true)
      reader.on('result', event => {
        endpoint?.reset()
        if (!paused && !stopped) onResult(event.result)
      })
      reader.on('partialresult', event => {
        if (paused || stopped) return
        const partial = event.result?.partial || ''
        endpoint?.partial(partial)
        onPartial?.(partial)
      })
      return reader
    }
    let recognizer = createRecognizer()
    processor = createMiraAudioCapture(context, useWorklet, samples => {
      if (paused || stopped) return
      const action = endpoint?.advance(samples)
      if (action === 'skip') return
      if (action === 'restart') {
        // Discard stale speech context without reloading the model or microphone.
        recognizer.remove()
        recognizer = createRecognizer()
        return
      }
      recognizer.acceptWaveformFloat(samples, context.sampleRate)
      if (action === 'finalize') recognizer.retrieveFinalResult()
    })
    source = context.createMediaStreamSource(stream)
    source.connect(processor.node)
    // Worklet outputs silence; keeping it connected schedules capture without feedback.
    processor.node.connect(context.destination)
    stream.getAudioTracks().forEach(track => track.addEventListener('ended', () => { if (!stopped) { stop(); onError(new Error('Microphone disconnected. Please reconnect it.')) } }))
    return { stream, stop, setPaused: value => { paused = value; endpoint?.reset() }, flush: () => recognizer.retrieveFinalResult() }
  } catch (error) { stop(); throw error }
}

export async function storeMiraVoiceProfile(owner, value) {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open('talio-mira-local-voice', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('profiles')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const tx = database.transaction('profiles', value === undefined ? 'readonly' : 'readwrite')
      const store = tx.objectStore('profiles')
      const request = value === undefined ? store.get(owner) : value === null ? store.delete(owner) : store.put(value, owner)
      tx.oncomplete = () => resolve(value === undefined ? request.result : undefined)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error || new Error('Local storage was interrupted.'))
    })
  } finally { database.close() }
}
