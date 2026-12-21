import { getAuthAndDatabase } from '@/lib/auth'
import { WATCHDOG_STORE, recordDesktopEvent } from '@/lib/services/desktopWatchdog.server'

export const runtime = 'nodejs'

export async function POST(request) {
  if (!/^Bearer \S+$/.test(request.headers.get('authorization') || '')) {
    return Response.json({ error: 'Desktop sign-in required' }, { status: 401 })
  }
  try {
    const auth = await getAuthAndDatabase(request, WATCHDOG_STORE)
    if (!auth.success) return Response.json({ error: 'Access denied' }, { status: auth.status || 401 })
    const body = await request.json().catch(() => null)
    const result = await recordDesktopEvent(auth.database, auth.user, body)
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    const status = [400, 403, 409, 429].includes(error.status) ? error.status : 500
    return Response.json({ error: 'Desktop session could not be updated' }, { status })
  }
}
