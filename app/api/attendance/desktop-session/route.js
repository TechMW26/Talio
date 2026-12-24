import { getAuthAndDatabase } from '@/lib/auth'
import { emitAttendanceUpdate } from '@/lib/realtimeEvents'
import { WATCHDOG_STORE, recordDesktopEvent } from '@/lib/services/desktopWatchdog.server'

export const runtime = 'nodejs'

export async function POST(request) {
  if (!/^Bearer \S+$/.test(request.headers.get('authorization') || '')) {
    return Response.json({ error: 'Desktop sign-in required' }, { status: 401 })
  }
  try {
    const auth = await getAuthAndDatabase(request, WATCHDOG_STORE)
    if (!auth.success) return Response.json({ error: 'Access denied' }, { status: auth.status || 401 })
    if (auth.user.sessionClient !== 'desktop') {
      return Response.json({ error: 'Desktop sign-in required' }, { status: 403 })
    }
    const body = await request.json().catch(() => null)
    const result = await recordDesktopEvent(auth.database, auth.user, body)
    if (result.checkedOut) {
      // Request a fresh timecard on mobile only after the transaction commits.
      emitAttendanceUpdate(null, [auth.user._id || auth.user.userId], {
        action: 'check-out', databaseName: auth.database.databaseName,
      })
    }
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    const status = [400, 403, 409, 429].includes(error.status) ? error.status : 500
    return Response.json({ error: 'Desktop session could not be updated' }, { status })
  }
}
