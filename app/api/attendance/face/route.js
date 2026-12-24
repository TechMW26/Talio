import { getAuthAndDatabase } from '@/lib/auth'
import { ATTENDANCE_DATABASE_OPTIONS } from '@/lib/platform/firestoreAttendance.server'
import { checkTenantFeatureAccess } from '@/lib/companyFeatures.server'
import { rateLimit } from '@/lib/security/rateLimiter'
import { manage } from '@/lib/faceClock/profiles.server'
import { readBody, rejected, reply } from '@/lib/faceClock/kiosk.server'

export async function POST(request) {
  try {
    const auth = await getAuthAndDatabase(request, ATTENDANCE_DATABASE_OPTIONS)
    if (!auth.success) return reply({ message: 'Sign in to manage face attendance.' }, auth.status || 401)
    const body = await readBody(request)
    if (body.action !== 'remove' && body.action !== 'disable' &&
      !(await checkTenantFeatureAccess(auth, { allOf: ['attendanceMachines'] })).success) {
      return reply({ message: 'Attendance machines are disabled for this organisation.' }, 403)
    }
    if (!(await rateLimit('FACE_MANAGE', auth.tenant.databaseName + ':' + auth.user._id)).allowed) return reply({ message: 'Please wait a minute.' }, 429)
    return reply(await manage(auth, body))
  } catch (error) { return rejected(error) }
}
