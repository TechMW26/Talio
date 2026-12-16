import { NextResponse } from 'next/server'
import { getAuthAndDatabase } from '@/lib/auth'
import { rateLimit, buildRateLimitHeaders } from '@/lib/security/rateLimiter'
import { requestAgentSModel, validateAgentSMessages, validateDesktopExecutionHistory } from '@/lib/ai/agentSProxy'
import { parseScreenVerdict } from '@/lib/ai/miraScreenVerdict'

export const runtime = 'nodejs'
export const maxDuration = 60
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
export async function POST(request) {
  const auth = await getAuthAndDatabase(request)
  if (!auth.success) return reply({ success: false }, 401)
  const limit = await rateLimit('MIRA_COMPUTER', `${auth.tenant.databaseName}:${auth.user._id}`)
  if (!limit.allowed) return NextResponse.json({ success: false, message: 'Desktop vision is busy. Please try again shortly.' }, { status: 429, headers: { 'Cache-Control': 'no-store', ...buildRateLimitHeaders(limit) } })
  let body
  try {
    const reader = request.body?.getReader()
    if (!reader) return reply({ success: false }, 400)
    const chunks = []; let size = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 4 * 1024 * 1024) { await reader.cancel(); return reply({ success: false }, 413) }
      chunks.push(Buffer.from(value))
    }
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (body.verificationGoal !== undefined && (typeof body.verificationGoal !== 'string' || !body.verificationGoal.trim() || body.verificationGoal.length > 3000)) return reply({ success: false }, 400)
    validateAgentSMessages(body.messages)
    validateDesktopExecutionHistory(body.executionHistory)
  } catch { return reply({ success: false, message: 'Invalid desktop model request.' }, 400) }
  try {
    if (body.verificationGoal !== undefined) {
      const text = await requestAgentSModel(body.messages, { verificationGoal: body.verificationGoal, signal: request.signal })
      return reply({ success: true, verdict: parseScreenVerdict(text) })
    }
    return reply({ success: true, text: await requestAgentSModel(body.messages, { executionHistory: body.executionHistory, signal: request.signal, bypassCache: body.bypassCache === true, cacheScope: { tenant: auth.tenant.databaseName, user: String(auth.user._id) } }) })
  } catch { return reply({ success: false, message: 'Desktop vision could not respond. No new input was sent.' }, 502) }
}
