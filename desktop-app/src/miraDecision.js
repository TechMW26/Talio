'use strict';

// Shared by the authenticated voice/chat routes and Electron. Match a whole
// utterance, never a prefix, quoted command, or text destined for another app.
const shortcuts = [
  [/^(?:(?:go|switch) to (?:the )?)?next (?:browser )?tab$|^अगल[ेा] टैब(?: पर जाओ| खोलो)?$/u, 'next_tab', 'Next tab'],
  [/^(?:(?:go|switch) to (?:the )?)?previous (?:browser )?tab$|^पिछल[ेा] टैब(?: पर जाओ| खोलो)?$/u, 'previous_tab', 'Previous tab'],
  [/^(?:open (?:a )?new (?:browser )?tab|new tab|नया टैब खोलो)$/u, 'new_tab', 'New tab'],
  [/^(?:zoom in|ज़ूम इन करो|जूम इन करो)$/u, 'zoom_in', 'Zoom in'],
  [/^(?:zoom out|ज़ूम आउट करो|जूम आउट करो)$/u, 'zoom_out', 'Zoom out'],
  [/^(?:scroll (?:the page )?down|page down|नीचे स्क्रॉल करो)$/u, 'page_down', 'Page down'],
  [/^(?:scroll (?:the page )?up|page up|ऊपर स्क्रॉल करो)$/u, 'page_up', 'Page up'],
  [/^(?:open find (?:on|in) (?:this|the) page|find on page)$/u, 'find', 'Find on page'],
];
function desktopShortcut(goal) {
  if (typeof goal !== 'string' || goal.length > 120) return null;
  const text = goal.trim().toLowerCase().replace(/\s+/gu, ' ')
    .replace(/^(?:(?:hey mira|mira|मीरा|please|कृपया)[, ]+)+/u, '').replace(/[.!।]+$/u, '');
  if (text === 'focus the search field' || text === 'focus search field' || text === 'सर्च बॉक्स पर जाओ')
    return { type: 'focus_search', label: 'Focus search' };
  const match = shortcuts.find(([pattern]) => pattern.test(text));
  return match ? { type: 'key', key: match[1], label: match[2] } : null;
}

// Buttons, recipients, file selection and compound-task completion need Agent S.
function decideDesktopRoute(goal) {
  const text = String(goal || '').trim();
  const shortcut = desktopShortcut(text);
  if (shortcut) return { route: 'FAST', needsScreen: false, action: shortcut, reason: 'Explicit foreground shortcut.' };
  // Explicit browser requests must not be redirected to an installed client.
  if (/\b(?:website|web version|in (?:the )?(?:browser|safari|chrome|edge|firefox))\b/i.test(text)) return { route: 'COGNITIVE', needsScreen: true, reason: 'Respect the explicitly requested browser destination.' };
  // Media requests name the destination later in the sentence. Launch only
  // that installed app here; selecting a song and verifying playback still
  // belongs to the visual executor (activation is never task completion).
  const media = !/\b(?:don't|do not|never|cancel|instead)\b|मत|नहीं/iu.test(text) && text.match(/^(?:(?:please|mira)[,\s]+)*(?:play|resume|pause)\b.+?\b(?:on|in|using)\s+(?:the\s+)?(youtube\s*music|spotify)(?:\s+(?:app|application))?(?=$|[.!?,;])/iu);
  if (media) return { route: 'FAST', needsScreen: true, continueCognitive: true, reason: 'Activate the requested media application before visual playback control.', action: { type: 'open_app', name: /^youtube/i.test(media[1]) ? 'YouTube Music' : 'Spotify' } };
  const match = text.match(/^(?:(?:please|mira|hey mira)[,\s]+)*(?:open|launch|focus|restore|bring up|switch to)\s+(?:the\s+)?(talio|youtube\s*music|whats\s*app|telegram|signal|slack|outlook|gmail|discord|spotify|notes|calculator|finder|textedit|chrome|safari|notepad)(?:\s+(?:app|application))?(?=$|[\s.!?,])/iu);
  if (!match) return { route: 'COGNITIVE', needsScreen: true, reason: 'The requested target requires current desktop context.' };
  const name = /^whats\s*app$/i.test(match[1]) ? 'WhatsApp' : /^youtube\s*music$/i.test(match[1]) ? 'YouTube Music' : match[1];
  const remainder = text.slice(match[0].length).trim();
  // A known-name prefix is not an exact app: "YouTube Music Player" may be
  // a different installed application. Let the planner resolve the full name.
  if (remainder && !/^(?:[.!?,;]|and\b|then\b|to\b|but\b)/i.test(remainder)) return { route: 'COGNITIVE', needsScreen: true, reason: 'Resolve the full application name before launching.' };
  const continueCognitive = !/^[.!?]*$/.test(remainder);
  return { route: 'FAST', needsScreen: continueCognitive, continueCognitive, reason: 'Activate the named application natively before any visual planning.', action: { type: 'open_app', name } };
}

function sameWindowFrame(a, b) {
  if (a == null || b == null) return a == null && b == null;
  return ['x', 'y', 'width', 'height'].every(key => Number.isFinite(a[key]) && Number.isFinite(b[key]) && Math.abs(a[key] - b[key]) <= 1);
}

module.exports = { decideDesktopRoute, desktopShortcut, sameWindowFrame };
