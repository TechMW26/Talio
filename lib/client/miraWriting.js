export async function requestMiraDraft({ scope, config, label, topic, original, instructions, limit }, signal) {
  const admin = scope === 'superadmin'
  const token = localStorage.getItem(admin ? 'superadmin_token' : 'token')
  if (!token) throw new Error('Sign in again to write with Mira.')
  // Retain the dedicated project, task, job, meeting and other writing prompts.
  // For a rewrite send only this field, not the rest of the form.
  let path = admin ? '/api/superadmin/generate-text' : '/api/ai/generate-text'
  let payload = { type: 'field', context: { label, topic, original, instructions, limit } }
  const useTemplate = !admin && config?.type && config.topic?.trim() && !instructions.trim()
  if (useTemplate && config.type === 'idea') {
    path = '/api/ideas/expand'
    payload = { title: topic, description: original, category: config.context.category }
  } else if (useTemplate && !original.trim()) {
    payload = { type: config.type, context: config.context }
  }
  const response = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload), signal,
  }).catch(() => { throw new Error('Could not reach Mira. Check your connection and try again.') })
  const data = await response.json().catch(() => null)
  const text = path === '/api/ideas/expand' ? data?.data?.expandedDescription : data?.text
  if (!response.ok || !data?.success || typeof text !== 'string' || !text.trim()) {
    throw new Error(data?.message || 'Mira could not write a draft. Please try again.')
  }
  return text.trim()
}
