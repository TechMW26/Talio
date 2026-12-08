let cached
const identity = () => localStorage.getItem('token') || document.cookie.match(/(?:^|;\s*)token=([^;]+)/)?.[1] || ''
// Omit the header when the session is cookie-only. An empty "Bearer" header
// otherwise overrides the valid same-origin cookie in Talio authentication.
export const miraVoiceAuthHeaders = (token = identity()) => token ? { Authorization: `Bearer ${token}` } : {}
export function prewarmMiraVoice(onDemand = false) {
  const owner = identity()
  if (!owner && !onDemand) return Promise.resolve(null)
  if (owner && cached?.owner === owner && Date.now() - cached.time < 60000) return cached.promise
  const entry = { owner, time: Date.now() }
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12000)
  entry.promise = fetch('/api/ai/mira-voice/token', { method: 'POST', headers: miraVoiceAuthHeaders(owner), signal: controller.signal })
    .then(async response => {
      const body = await response.json()
      if (!response.ok) throw new Error(body.message || 'Voice connection unavailable.')
      if (typeof body.token !== 'string' || !body.token) throw new Error('No recognition token received. Please retry the microphone.')
      return body.token
    })
    .catch(error => { if (cached === entry) cached = null; throw error })
    .finally(() => clearTimeout(timeout))
  if (owner) cached = entry
  return entry.promise
}
export async function takeMiraVoiceToken() {
  const pending = prewarmMiraVoice(true)
  cached = null // A single-use token is never handed to two sessions.
  return pending
}
