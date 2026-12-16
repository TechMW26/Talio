// Routing is not permission: the actions API resolves people inside the
// authenticated tenant, and the destination checks access again.
const display = /\b(?:show|open|view|display|kholo|dikhao)\b|दिखा|खोल|देखना/iu
const excluded = /^(?:please\s+)?(?:explain|why|what|translate|how (?:can|do|to)|if |suppose|write|draft|say|send|message)\b|\b(?:never|don't|don’t|do not|instead|cancel|skip|then|and|except)\b|मत|नहीं|कैसे|भेज|फिर |और |["“”]/iu
export function employeeViewIntent(text) {
  if (!display.test(text) || excluded.test(text)) return null
  if (/\b(?:screenshots?|screen captures?)\b|स्क्रीनशॉट/iu.test(text) &&
      /\b(?:of|for|from|work|employee|activity|yesterday|today|on)\b|'s|’s|\d|के |की |का |कल|आज/iu.test(text)) return 'view_productivity'
  if (/\battendance\b|अटेंडेंस|हाज़िरी|उपस्थिति/iu.test(text) &&
      /report|calendar|history|रिपोर्ट|उनकी|उसकी|'s|’s|की /iu.test(text) &&
      !/\b(?:my|our|team|everyone|all employees|department)\b|मेरी|टीम|सबकी/iu.test(text)) return 'view_attendance'
  return null
}

export function isMiraViewRetry(text) {
  return /^(?:(?:mira|please|मीरा)[,\s]+)*(?:(?:it |you )?(?:didn['’]?t|did not|couldn['’]?t|could not) open(?: it)?|(?:open|show) (?:it|them) again|(?:please )?(?:try again|retry)|खोल नहीं (?:पाए|पायी|पाई|पाया|पायीं)|नहीं खुला|फिर से (?:खोलो|दिखाओ|कोशिश करो)|दोबारा खोलो)[.!।\s]*$/iu.test(text.trim())
}

export function miraViewRequest(text, history, bank) {
  let request = text
  if (isMiraViewRetry(text)) {
    // Re-open only the immediately preceding read, never a historical write.
    const previous = history.findLast(item => item.role === 'user')?.content
    if (!previous || !employeeViewIntent(previous)) return null
    request = previous
  }
  const type = employeeViewIntent(request)
  if (!type) return null
  const last = bank?.tasks?.length === 1 ? bank.tasks[0] : null
  const retry = request !== text && last?.request === request && last.action?.type === type && !last.uncertain
  return { type, request, action: retry ? last.action : null }
}

// A complete date-only request can skip model extraction. Leave time windows,
// ambiguous dates, pronouns and compound commands to the structured planner.
const months = ['january जनवरी', 'february फरवरी फ़रवरी', 'march मार्च', 'april अप्रैल', 'may मई', 'june जून',
  'july जुलाई', 'august अगस्त', 'september सितंबर सितम्बर', 'october अक्टूबर', 'november नवंबर नवम्बर', 'december दिसंबर दिसम्बर']
export function explicitGalleryRequest(text, now = new Date()) {
  const match = text.trim().match(/^(?:(?:please|mira|मीरा|कृपया)[, ]+)*(?:मुझे\s+|(?:show|open|view)(?: me)? (?:the )?(?:screenshots? (?:for|of) )?)([\p{L}\p{M}.-]+(?: [\p{L}\p{M}.-]+){0,2})(?: के |['’]s (?:work )?screenshots? (?:on|from|for) | (?:on|from|for) )(\d{1,2})(?:st|nd|rd|th)?\s+([\p{L}\p{M}]+)(?:[ ,]+(\d{4}))?(?: के (?:काम के )?(?:screenshots?|स्क्रीनशॉट) (?:दिखाओ|खोलो|दिखाइए))?[.!।\s]*$/iu)
  if (!match || employeeViewIntent(text) !== 'view_productivity') return null
  const [, employee, day, label, suppliedYear] = match
  if (/^(?:him|her|them|their|his|us|my|मुझे|उनके|उसके)$/iu.test(employee)) return null
  const month = months.findIndex(names => names.split(' ').includes(label.toLowerCase())) + 1
  if (!month) return null
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(now)
  const suffix = '-' + String(month).padStart(2, '0') + '-' + day.padStart(2, '0')
  const year = suppliedYear || (Number(today.slice(0, 4)) - Number(suffix > today.slice(4)))
  return { type: 'view_productivity', fields: { employee, date: year + suffix } }
}

export function miraNarratesExecution(message) {
  if (/^(?:sure|ok(?:ay)?|on it|ठीक है|करती हूँ)[.!\s।]*$/iu.test(message?.trim())) return true
  return /\b(?:done|completed|opened|sent|created|assigned|scheduled|starting|opening|retrying|i(?:'ll|’ll| will| am|['’]m| have|['’]ve) (?:now |just )?(?:open|show|try|send|create|do|start|check|run|continu|proceed|retr))|(?:खोल|दिखा|कर|भेज|बना|कोशिश कर)\s*(?:द[ीिे]|रह|त[ीा]|चुक|दू)|हो गया/iu.test(message || '')
}
