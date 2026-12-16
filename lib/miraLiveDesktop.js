import { decideDesktopRoute } from '../desktop-app/src/miraDecision'
import { needsMiraTaskCoordination } from './miraOrchestration'
import { miraDesktopIntent } from './miraDesktopIntent'

// This decision is shared by microphone, client and authenticated chat. It
// selects a route only. The original committed transcript is always the goal.
export function liveDesktopRoute(text) {
  if (!text || text.length > 600 || needsMiraTaskCoordination(text) ||
      /[?]|\b(?:no|not|never|don['’]?t|instead|cancel|stop|wait|unless|if|maybe|camera|webcam|bye)\b|मत|रुको|नहीं|कैमरा/iu.test(text)) return null
  const route = decideDesktopRoute(text)
  if (route.route !== 'FAST') return null
  // Leave open-ended, mixed and consequential requests to the regular router.
  if (route.continueCognitive &&
      (!/\b(?:play|resume|pause|search|type|enter|calculate|find|scroll|zoom)\b/i.test(text) ||
       /\b(?:send|post|publish|pay|buy|delete|submit|transfer|install|share|message|call)\b/i.test(text))) return null
  return miraDesktopIntent(text) ? route : null
}

export function wantsDesktopAnswer(text) {
  return /\b(?:what|how|why|where|which|who|when|tell me|say|read|explain|summari[sz]e|report|describe|announce|let me know|out loud|aloud|batao|sunao|padho)\b|बताओ|बता दो|बताइ|सुनाओ|सुनाइ|पढ़|क्या|कौन|कब|कैसे|कितन|कहाँ/iu.test(text)
}

export function desktopSpeechIntent(text) {
  const command = text.trim().toLowerCase().replace(/^(?:(?:hey mira|mira|please|मीरा|कृपया)[,\s]+)+/u, '').replace(/[,!।.\s]+$/u, '')
  const directive = command.replace(/^(?:(?:and then|and|then|now|फिर|अब|और)[,\s]+)+/u, '')
  if (/^(?:stop|stop (?:that|this|the task|typing|now)|cancel(?: that| this| the task)?|wait|hold on|never mind|ruk jao|ruko|रुक(?:ो| जाओ| जाइए)|बस करो|रहने दो)(?:[,\s]+(?:please|mira|मीरा))?$/u.test(directive)) return 'stop'
  if (/^(?:no|don't|don’t|do not|instead|actually|wait|stop|cancel|wrong|not that|नहीं|रुको|मत|गलत)(?:[\s,.!।]|$)/u.test(directive)) return 'correct'
  if (/^(?:(?:and )?then|next|after that|and|now|also|फिर|उसके बाद|इसके बाद|और|अब)(?:[\s,.!।]|$)/u.test(command) || liveDesktopRoute(text)) return 'append'
  return 'replace'
}

// A possible correction can withhold the NEXT input, never grant one. The
// final transcript resolves the ambiguity. Lost speech fails closed.
export function createDesktopHold(signal, onTimeout) {
  let held, release, timer
  function clear() {
    clearTimeout(timer)
    release?.()
    held = release = null
    signal.removeEventListener('abort', clear)
  }
  return {
    pause() {
      if (held || signal.aborted) return
      held = new Promise(resolve => { release = resolve })
      signal.addEventListener('abort', clear, { once: true })
      timer = setTimeout(onTimeout, 4000)
    },
    pending: () => held,
    clear,
  }
}
