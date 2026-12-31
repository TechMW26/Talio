import { getAuthAndDatabase } from '@/lib/auth'
import { workerSetup } from '@/lib/services/windowsWorker.server'

const headers = { 'Cache-Control': 'no-store' }
export async function POST(request) {
  try {
    const auth = await getAuthAndDatabase(request)
    if (!auth.success) return new Response(null, { status: 401 })
    const body = await request.json().catch(() => null)
    if (!['status', 'pair'].includes(body?.action)) return new Response(null, { status: 400 })
    const status = await workerSetup(auth.database, auth.user, body.action === 'pair')
    return status ? Response.json(status, { headers }) : new Response(null, { status: 403 })
  } catch {
    return new Response(null, { status: 503 })
  }
}
