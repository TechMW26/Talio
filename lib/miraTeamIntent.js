// Shared by the voice handoff and chat. Only short, explicit read requests
// belong here. Let the normal planner handle editing, quoted text and filters.
export function miraTeamIntent(message) {
  const text = String(message || '').trim().normalize('NFC').toLowerCase()
  if (text.length > 500 || !/(?:\b(?:team|department|dept)\b|टीम|विभाग|डिपार्टमेंट)/u.test(text)) return null
  if (/["“”\x60]|(?:\b(?:not|never|don't|dont|stop|cancel|create|add|edit|assign|reassign|update|send|email|message|schedule|delete|remove|approve|reject|export|download|share|explain how|how (?:to|do i)|instead|except|only|last|previous|yesterday|week|year|today|tomorrow|between|before|after|since|priority|overdue|completed|project|projects|attendance|leave|salary|review|ratings?|goals?|mat|nahi)\b)|\d|नहीं|मत |बना|भेज|हटा|पिछल|कल |आज |सप्ताह|साल|असाइन करो/iu.test(text)) return null
  const performance = /\bperformance\b|परफॉर्मेंस|परफ़ॉर्मेंस|प्रदर्शन/u.test(text)
  const roster = /\b(?:tasks?|assignments?|who(?:'s)? (?:is )?(?:doing|working))\b|टास्क|कौन.*काम/u.test(text)
  const report = /\b(?:summary|summari[sz]e|breakdown|tell|list|who|what|kaun|batao|bataiye|how|stats|numbers|which)\b|सारांश|समरी|कौन|किस|बताओ|बताइ|बता दो|कैसा|कितन/u.test(text)
  const open = /\b(?:open|navigate to|go to|kholo|khol do)\b|खोल/u.test(text)
  if ((!performance && !roster) || (open && !report) || (!report && !/\b(?:show|display)\b|दिखा/u.test(text))) return null
  if (open && !performance && !/team members|टीम मेंबर/u.test(text)) return null
  // Capture an explicit name separately from "my team" or the page title.
  // Reject unmatched names later rather than silently widening to everyone.
  const names = []
  for (const part of text.split(/\b(?:and|aur|in|for|of|on|from|please|show|list|open|mein|meri|my|our|the|by|to|about|your|across|how is|what is)\b|[,.?!।]|में|और|मेरी|मेरे|मेरा|हमारी|एक बार|करो|दिखाओ|बताओ/u)) {
    const match = part.trim().match(/^(.+?)\s+(department|dept|team|विभाग|टीम|डिपार्टमेंट)(?:\s|$)/u)
    if (match && !/^(?:team|टीम|talio|all|entire|whole|this|your|apni|अपनी)$/u.test(match[1])) names.push(match[1])
  }
  return { performance, roster, open, names: [...new Set(names)], hindi: /[\u0900-\u097f]/u.test(text) }
}

export function miraNeedsResult(message) {
  const text = String(message || '')
  return /(?:\b(?:and|then|aur|phir)\b|और|फिर|[,;])\s*(?:\b(?:also |then )?(?:summari[sz]e|tell|list|explain|read|report|create|assign|invite|send|add|edit|check|find|schedule|update|give|calculate|show|count)\b|[^.।!?]{0,100}(?:summary|सारांश|बताओ|बता दो|दिखाओ|बनाओ|भेजो|batao))/iu.test(text)
}
