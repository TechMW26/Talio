import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { getAuthAndDatabase } from './auth'
import { buildCachePattern, clearCachePattern } from './cache'
import { emitEvent, EVENTS } from './eventBus'
import { sendLeaveApprovedNotification, sendLeaveRejectedNotification, sendLeaveRequestNotification } from './notificationService'
import { LEAVE_STORE_OPTIONS, canApproveLeave, listLeaveRequests, submitLeaveRequest, transitionLeaveRequest, populateLeaves } from './leaveRequests.server'
import { collectFirestorePages } from './platform/firestoreQueries.server'
import { createLeaveApprovalNotification, dismissNotificationsForReference } from './actionableNotifications'
import { getActionableDatabase } from './actionableNotificationStore.server'

const APPROVER_ROLES = ['admin', 'super_admin', 'hr', 'manager', 'department_head', 'team_lead', 'department_manager']
// Everyone who could approve this request, using the same rule the approve action enforces.
export async function leaveApprovers(database, record) {
  const employee = await database.get('employees', String(record.employee))
  if (!employee) return []
  const departmentId = String(employee.department?._id || employee.department || '')
  const department = departmentId ? await database.get('departments', departmentId) : null
  const users = await collectFirestorePages(database, 'users', { filters: [{ field: 'isActive', operator: '==', value: true }] })
  return users.filter(user => (APPROVER_ROLES.includes(user.role) || user.isDepartmentHead) && canApproveLeave(user, employee, department)).slice(0, 25)
}

async function notifyApprovers(auth, record, response, applicantUserId) {
  const approvers = (await leaveApprovers(auth.database, record)).filter(user => String(user._id) !== String(applicantUserId))
  if (!approvers.length) return
  const person = response?.employee || {}
  const employeeName = `${person.firstName || ''} ${person.lastName || ''}`.trim() || 'An employee'
  const leaveType = response?.leaveType?.name || response?.requestLabel || record.leaveTypeName || 'leave'
  const days = record.split ? record.split.paidDays + record.split.lwpDays : record.numberOfDays
  const endDate = record.split?.parts?.at(-1)?.endDate || record.endDate
  const day = value => new Date(value).toISOString().slice(0, 10)
  const actionable = getActionableDatabase(auth)
  await Promise.all(approvers.map(user => createLeaveApprovalNotification(actionable, {
    targetUserId: String(user._id), leaveId: String(record._id), leaveType, employeeName, employeeId: String(applicantUserId),
    startDate: record.startDate, endDate, days, reason: record.reason,
  }).catch(() => null)))
  await sendLeaveRequestNotification({
    database: auth.database, leaveId: String(record._id), employeeId: String(applicantUserId), employeeName, leaveType,
    startDate: day(record.startDate), endDate: day(endDate), approverIds: approvers.map(user => String(user._id)),
  })
}

export async function afterChange(auth, record, response, { created = false } = {}) {
  await Promise.all(['leave-balance', 'dashboard:unified', 'dashboard:employee-stats', 'dashboard:manager-stats', 'dashboard:hr-stats'].map(namespace => clearCachePattern(buildCachePattern({ tenantId: auth.tenant.databaseName, namespace, userId: '*' })).catch(() => {})))
  try {
    const users = (await auth.database.list('users', { filters: [{ field: 'employeeId', operator: '==', value: String(record.employee) }], limit: 2 })).records
    // No empty-target broadcasts: tenants can contain overlapping legacy IDs.
    if (users.length === 1) {
      if (['approved', 'rejected'].includes(record.status)) {
        const payload = { database: auth.database, leaveId: record._id, employeeId: users[0]._id, leaveType: response.leaveType?.name || response.requestLabel, startDate: new Date(record.startDate).toISOString().slice(0, 10), endDate: new Date(record.endDate).toISOString().slice(0, 10), approvedBy: record.approverUserId, rejectedBy: record.approverUserId, reason: record.rejectionReason }
        await (record.status === 'approved' ? sendLeaveApprovedNotification(payload) : sendLeaveRejectedNotification(payload))
      }
      await emitEvent(EVENTS.LEAVE_STATUS_CHANGED, { leaveId: record._id, status: record.status, employeeId: record.employee }, { userIds: [users[0]._id], databaseName: auth.tenant.databaseName })
    }
  } catch { console.error('[Leave] Post-commit notification needs retry') }
  // Tell the approvers about a new request, with Approve/Reject right in the notification.
  if (created && record.status === 'pending') {
    try { await notifyApprovers(auth, record, response, auth.user._id || auth.user.userId) } catch { console.error('[Leave] Approver notification needs retry') }
  }
  // Once anyone decides, clear the Approve/Reject cards the other approvers still hold.
  if (['approved', 'rejected', 'cancelled'].includes(record.status)) {
    try { await dismissNotificationsForReference(getActionableDatabase(auth), 'Leave', String(record._id)) } catch { console.error('[Leave] Approval cards need cleanup') }
  }
}
export async function handleLeaveRequest(request, { params, actionEndpoint = false, method = request.method } = {}) {
  try {
    const auth = await getAuthAndDatabase(request, LEAVE_STORE_OPTIONS)
    if (!auth.success) return NextResponse.json({ success: false, message: auth.message }, { status: auth.status || 401 })
    if (method === 'GET') return NextResponse.json({ success: true, data: await listLeaveRequests(auth.database, auth.user, new URL(request.url).searchParams) })
    let record
    if (method === 'POST') record = await submitLeaveRequest(auth.database, auth.user, await request.json())
    else {
      const { id } = await params
      const input = method === 'DELETE' ? {} : await request.json()
      const status = method === 'DELETE' ? 'cancelled' : actionEndpoint ? ({ approve: 'approved', reject: 'rejected' })[input.action] : input.status
      record = await transitionLeaveRequest(auth.database, auth.user, id, { status, reason: input.rejectionReason || input.reason || input.approvalComments || '' })
    }
    const data = (await populateLeaves(auth.database, [record]))[0]
    await afterChange(auth, record, data, { created: method === 'POST' })
    const splitMessage = method === 'POST' && record.split
      ? `Request submitted as ${record.split.paidDays} paid day(s) and ${record.split.lwpDays} LWP day(s) for the notice period`
      : method === 'POST' ? 'Request submitted successfully' : `Leave request ${record.status} successfully`
    return NextResponse.json({ success: true, message: splitMessage, ...(method !== 'DELETE' ? { data } : {}) }, { status: method === 'POST' ? 201 : 200 })
  } catch (error) {
    if (error.status) return NextResponse.json({ success: false, message: error.message }, { status: error.status })
    // Unexpected failures were silent before: log them with a short code the user can share.
    const ref = randomBytes(3).toString('hex').toUpperCase()
    console.error(`[Leave] ${method} failed (ref ${ref}):`, error)
    return NextResponse.json({ success: false, message: `Unable to process leave request. Please share this code with the tech team: ${ref}`, ref }, { status: 500 })
  }
}
