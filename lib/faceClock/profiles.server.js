import { randomBytes, createHash } from 'node:crypto'
import { decryptSecret, encryptSecret } from '@/lib/secretEncryption'
import { attendanceId, listAttendanceRecords } from '@/lib/platform/firestoreAttendance.server'
import { checkEnrollment, failure, readScan } from './recognition.server'
import { clockWorkplaces } from './workplaces.server'
import { faceDataStatus } from './status.server'

export const hash = s => createHash('sha256').update(s).digest('hex')
export const nonce = () => randomBytes(24).toString('hex')
export const activeEmployee = employee => employee && employee.isActive !== false &&
  ['active', 'probation', 'notice-period', 'notice_period'].includes(String(employee.status).toLowerCase())

const seal = (databaseName, id, vectors) => encryptSecret(JSON.stringify({ databaseName, id, vectors }))
export async function profiles(db, databaseName) {
  const records = await listAttendanceRecords(db, 'faceprofiles', [], 5000)
  return records.map(record => {
    const data = JSON.parse(decryptSecret(record.template))
    if (data?.databaseName !== databaseName || data.id !== record._id || !data.vectors?.length) throw failure('Face clock unavailable.', 503)
    return { ...record, vectors: data.vectors }
  })
}

export async function manage({ user, tenant, database: db }, body) {
  const employeeId = attendanceId(user.employeeId)
  const userId = String(user._id)
  const admin = user.role === 'admin'
  const info = await db.get('faceclock', 'config')
  if (body.action === 'overview') {
    if (!admin) throw failure('Only admins can manage the organisation clock.', 403)
    return clockWorkplaces(db, tenant)
  }
  if (body.action === 'onboarding') {
    if (!info?.enabled || !employeeId) return { required: false }
    const [employee, profile] = await Promise.all([
      db.get('employees', employeeId), db.get('faceprofiles', employeeId),
    ])
    const status = faceDataStatus(user, profile)
    // A profile linked to another login must be reviewed, not overwritten.
    const eligible = activeEmployee(employee) && (!profile || profile.userId === userId)
    return { faceDataStatus: status, required: Boolean(eligible && status === 'incomplete') }
  }
  if (body.action === 'status') {
    const profile = employeeId && await db.get('faceprofiles', employeeId)
    return {
      admin, enabled: !!info?.enabled, linked: !!employeeId,
      path: admin ? '/clock/' + encodeURIComponent(tenant.companySlug) : undefined,
      enrolled: faceDataStatus(user, profile) === 'complete',
      improve: !!profile && profile.userId === userId && profile.improve,
    }
  }
  if (admin && ['issue', 'disable'].includes(body.action)) {
    const enable = body.action === 'issue'
    const code = randomBytes(8).toString('hex').toUpperCase()
    await db.transaction(async tx => {
      const old = await tx.get('faceclock', 'config')
      const config = {
        _id: 'config', enabled: enable, epoch: enable && old?.enabled ? old.epoch : nonce(),
        updatedBy: userId, updatedAt: new Date(),
        codeHash: enable ? hash(code) : null, expires: enable ? Date.now() + 300000 : 0,
      }
      if (old) await tx.replace('faceclock', config)
      else await tx.create('faceclock', config)
    })
    return enable ? { code } : {}
  }
  if (!employeeId) throw failure('An employee account is required.', 403)
  if (body.action === 'remove') {
    await db.transaction(async tx => {
      const profile = await tx.get('faceprofiles', employeeId)
      if (profile?.userId === userId) await tx.delete('faceprofiles', employeeId)
    })
    return {}
  }
  if (body.action !== 'enroll' || body.consent !== true || !info?.enabled) throw failure('Enrollment unavailable.', 403)
  if (!activeEmployee(await db.get('employees', employeeId))) throw failure('An active employee account is required.', 403)
  const [samples, roster] = await Promise.all([readScan(body.frames), profiles(db, tenant.databaseName)])
  checkEnrollment(samples, roster)
  await db.transaction(async tx => {
    const config = await tx.get('faceclock', 'config')
    const account = await tx.get('users', userId)
    if (!account?.isActive || attendanceId(account.employeeId) !== employeeId ||
        !activeEmployee(await tx.get('employees', employeeId))) throw failure('An active employee account is required.', 403)
    if (!config?.enabled || config.epoch !== info.epoch || config.version !== info.version) throw failure('Settings changed. Please retry.', 409)
    await tx.replace('faceclock', { ...config, version: nonce() })
    await tx.create('faceprofiles', {
      _id: employeeId, userId, consentAt: new Date(), version: nonce(), improve: body.improve === true,
      template: seal(tenant.databaseName, employeeId, samples),
    })
  })
  return {}
}

// Re-check revocation and account mapping inside the same transaction as the punch.
// Never recreate a removed profile or learn from a rejected attendance event.
export function verifyAtWrite({ winner, confident, samples, device, databaseName }) {
  return async (tx, employee) => {
    const config = await tx.get('faceclock', 'config')
    const current = await tx.get('faceprofiles', winner._id)
    const user = await tx.get('users', winner.userId)
    if (!config?.enabled || config.epoch !== device.epoch || device.expires <= Date.now() ||
      current?.version !== winner.version || !user?.isActive || attendanceId(user.employeeId) !== winner._id ||
      !activeEmployee(employee) || String(employee._id) !== winner._id) throw failure('Please use regular attendance.', 403)
    if (current.improve && confident && Date.now() - (current.learnedAt || 0) > 86400000) {
      const vectors = [...winner.vectors.slice(0, 3), ...winner.vectors.slice(3).slice(-2), samples[1]]
      await tx.replace('faceprofiles', { ...current, version: nonce(), learnedAt: Date.now(),
        template: seal(databaseName, winner._id, vectors) })
    }
  }
}
