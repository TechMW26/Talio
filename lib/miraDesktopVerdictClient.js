// Older adaptive clients supply the current screenshot only in the local
// planner request. Never select one from an older conversational turn.
export function currentMiraFrame(messages) {
  const parts = messages?.findLast?.(message => message?.role === 'user')?.content
  const url = Array.isArray(parts) && parts.findLast(part => part?.type === 'image_url')?.image_url?.url
  return typeof url === 'string' && /^data:image\/(?:png|jpeg|webp);base64,/.test(url) ? url : null
}

export async function judgeMiraScreen({ goal, image, frame, planner, token, signal, relay }) {
  const agent = planner === 'agent-s-local'
  const source = image ? 'data:image/jpeg;base64,' + image : frame
  if (!source || !agent && !image) return 'unclear'
  const body = agent
    ? { verificationGoal: goal, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: source } }] }] }
    : { verification: true, goal, image, history: [] }
  try {
    const response = await relay(agent ? '/api/ai/mira-agent-s' : '/api/ai/mira-computer', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    })
    if (!response.ok) return 'unavailable'
    const result = await response.json()
    return result.success === true && ['verified', 'incomplete'].includes(result.verdict?.status)
      ? result.verdict.status : 'unclear'
  } catch {
    signal?.throwIfAborted()
    return 'unavailable'
  }
}
