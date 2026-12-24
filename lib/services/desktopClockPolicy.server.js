import { createHash, randomUUID } from 'node:crypto'
import { attendanceError, attendanceId } from '@/lib/platform/firestoreAttendance.server'
import { hasActiveDesktop } from './desktopAvailability.server'

// Kept separate from editable employee fields. An AI response never writes here.
const collection = 'desktopclockreviews'
const decisions = ['required', 'not-required', 'exception', 'unreviewed']
export const DESKTOP_REQUIRED = 'You need to activate your desktop to check in properly.'

export async function assignment(store, employee, titles) {
  const id = attendanceId(employee.designation)
  const designation = /^[a-f0-9]{24}$/i.test(id) ? (titles ? titles.get(id) : await store.get('designations', id)) : null
  const title = designation?.title || designation?.name || employee.designation?.title ||
    (typeof employee.designation === 'string' && !/^[a-f0-9]{24}$/i.test(id) ? id : '')
  const label = typeof title === 'string' ? title.trim() : ''
  const scope = createHash('sha256').update(JSON.stringify([
    employee._id, attendanceId(employee.userId), attendanceId(employee.company),
    attendanceId(employee.department), id, label,
  ])).digest('hex')
  return { title: label, scope }
}

export async function readClockReview(store, employeeId, pendingOnly = false) {
  const employee = await store.get('employees', employeeId)
  if (!employee) throw attendanceError('Employee not found.', 404)
  if (pendingOnly && !['active', 'probation', 'on_leave'].includes(employee.status)) throw attendanceError('Employee status changed.', 409)
  const { title, scope } = await assignment(store, employee)
  const prior = await store.get(collection, employeeId)
  const changed = !!prior && prior.scope !== scope
  return {
    title, scope, changed, revision: prior?.revision || null,
    decision: changed ? 'unreviewed' : prior?.decision || 'unreviewed',
  }
}

export async function saveClockReview(db, employeeId, actor, input, pendingOnly = false) {
  if (actor.role !== 'admin' || !actor._id) throw attendanceError('Administrator access required.', 403)
  if (!decisions.includes(input.decision)) throw attendanceError('Choose a review decision.')
  return db.transaction(async tx => {
    const current = await readClockReview(tx, employeeId, pendingOnly)
    if (pendingOnly && current.decision !== 'unreviewed') throw attendanceError('Already reviewed.', 409)
    if (current.scope !== input.scope || current.revision !== input.revision) {
      throw attendanceError('This assignment or review changed. Reopen it before saving.', 409)
    }
    if (!current.title && input.decision === 'required') throw attendanceError('Assign a job title before requiring a desktop.')
    const record = {
      _id: employeeId, scope: current.scope, decision: input.decision,
      reviewedBy: String(actor._id), reviewedAt: new Date(), revision: randomUUID(),
    }
    if (current.revision) await tx.replace(collection, record)
    else await tx.create(collection, record)
    return { ...current, changed: false, decision: record.decision, revision: record.revision }
  })
}

// Run on the server inside the clock-in transaction. Do not use browser
// presence, a client-supplied flag, the AI suggestion, or a past shift as proof.
export async function checkMobileDesktop(tx, employee, userId) {
  const employeeId = attendanceId(employee)
  const review = await tx.get(collection, employeeId)
  if (review?.decision !== 'required' || !review.reviewedBy || !review.revision) return false
  if (review.scope !== (await assignment(tx, employee)).scope) return false
  if (!userId || !(await hasActiveDesktop(tx, userId, employeeId))) {
    throw attendanceError(DESKTOP_REQUIRED, 403)
  }
  return true
}
