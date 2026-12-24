import { getCronAuthErrorResponse } from '@/lib/cronAuth'
import { checkAndTriggerNotifications } from '@/lib/attendanceNotificationScheduler'

export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(request) {
  const denied = getCronAuthErrorResponse(request)
  if (denied) return denied
  if (process.env.TALIO_LOCAL_ACCEPTANCE === '1') return Response.json({ success: true, skipped: true })
  try {
    const { triggered, errors } = await checkAndTriggerNotifications({ breaksOnly: true })
    return Response.json({
      success: !errors.length, failed: errors.length,
      queued: triggered.reduce((sum, item) => sum + item.sent, 0),
    }, { status: errors.length ? 503 : 200 })
  } catch {
    return Response.json({ success: false, message: 'Break reminder scheduler unavailable.' }, { status: 503 })
  }
}
