import { getAuthAndDatabase } from '@/lib/auth'
import { ATTENDANCE_DATABASE_OPTIONS } from '@/lib/platform/firestoreAttendance.server'
import { checkTenantFeatureAccess } from '@/lib/companyFeatures.server'
import { rateLimit } from '@/lib/security/rateLimiter'
import { manage } from '@/lib/faceClock/profiles.server'
import { manageListing } from '@/lib/faceClock/directory.server'
import { readBody, rejected, reply } from '@/lib/faceClock/kiosk.server'

export async function POST(request) {
  try {
    const auth = await getAuthAndDatabase(request, ATTENDANCE_DATABASE_OPTIONS)
    if (!auth.success && auth.code === 'FEATURE_DISABLED' &&
        (await readBody(request)).action === 'onboarding') return reply({ required: false })
    if (!auth.success) return reply({ message: 'Sign in to manage face attendance.' }, auth.status || 401)
    const body = await readBody(request)
    if (!(await rateLimit('FACE_MANAGE', auth.tenant.databaseName + ':' + auth.user._id)).allowed) return reply({ message: 'Please wait a minute.' }, 429)
    if (body.action !== 'remove' && body.action !== 'disable') {
      const onboarding = body.action === 'onboarding'
      const access = await checkTenantFeatureAccess(auth, { allOf: onboarding ? ['attendanceMachines', 'gpsAttendance'] : ['attendanceMachines'] })
      if (!access.success) {
        if (onboarding && access.code === 'FEATURE_DISABLED') return reply({ required: false })
        return reply({ message: 'Face clock is unavailable for this organisation.' }, access.status || 403)
      }
    }
    if (body.action === 'listing') return reply(await manageListing(auth, body.listed))
    if (body.action === 'disable') await manageListing(auth, false)
    const result = await manage(auth, body)
    if (body.action === 'status' && result.admin && result.enabled) Object.assign(result, await manageListing(auth))
    return reply(result)
  } catch (error) { return rejected(error) }
}
