import { useCallback, useEffect, useState } from 'react'

// One local recording, sliced at silent boundaries. No microphone or TTS service.
const cues = {
  front: [1.28, 1.34], left: [4.02, 1.45], right: [6.4, 2.18], back: [9.96, 1.56],
  closer: [12.96, 1.6], farther: [16.2, 1.36], alone: [18.47, 2.15], light: [21.23, 2.35],
}

function createGuide() {
  let context, buffer, player, pending, closed = false
  let opening = true
  const close = () => {
    closed = true
    stop()
    context?.close().catch(() => {})
  }
  const stop = () => {
    opening = false
    pending = null
    player?.stop()
    player = null
  }
  const speak = cue => {
    if (!context || closed || !cues[cue]) return
    resume()
    player = context.createBufferSource()
    player.onended = event => {
      if (player !== event.target) return
      player = null
      opening = false
      if (pending) play(pending)
    }
    player.buffer = buffer
    player.connect(context.destination)
    player.start(0, ...cues[cue])
  }
  const play = cue => {
    // A fast detector can request the first turn before the introduction ends.
    if (opening || !buffer) {
      pending = opening && cue === 'front' ? null : cue
      return
    }
    stop()
    speak(cue)
  }
  const resume = () => context?.resume().catch(() => {})
  try {
    // Unlock on the consent tap, including on mobile Safari.
    context = new (window.AudioContext || window.webkitAudioContext)()
    resume()
    fetch('/face-clock/guidance.mp3', { cache: 'force-cache' })
      .then(response => response.arrayBuffer())
      .then(bytes => context.decodeAudioData(bytes))
      .then(audio => {
        buffer = audio
        if (opening) speak('front')
        else if (pending) play(pending)
      })
      .catch(() => {}) // Visual arrows and live announcements remain available.
  } catch { /* Audio unavailable */ }
  return {
    play, stop, resume, close,
    cancelCue() {
      if (opening) pending = null
      else stop()
    },
    complete() {
      // Let the last cue finish without delaying navigation. Detach it from
      // the scanner's normal stop/close cleanup only after confirmed success.
      if (!player || context.state !== 'running') return
      const finishing = context
      player.onended = () => finishing.close().catch(() => {})
      player = null
      context = null
    },
  }
}

export default function useFaceGuide() {
  const [guide, setGuide] = useState(null)
  useEffect(() => () => guide?.close(), [guide])
  const setConsent = useCallback(enabled => setGuide(enabled ? createGuide() : null), [])
  return [guide, setConsent]
}
