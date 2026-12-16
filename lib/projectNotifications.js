/** Tenant-scoped project notifications; native database is mandatory. */

import { sendPushToUser, sendPushToUsers } from '@/lib/pushNotification'
import { projectDatabase, projectRows, projectFilter, projectId } from './projects.server'

// Notification type constants
export const PROJECT_NOTIFICATION_TYPES = {
  // Project-level
  PROJECT_INVITATION: 'project_invitation',
  PROJECT_INVITATION_ACCEPTED: 'project_invitation_accepted',
  PROJECT_INVITATION_REJECTED: 'project_invitation_rejected',
  PROJECT_COMPLETION_REQUESTED: 'project_completion_requested',
  PROJECT_APPROVED: 'project_approved',
  PROJECT_REJECTED: 'project_rejected',
  PROJECT_MEMBER_ADDED: 'project_member_added',
  PROJECT_MEMBER_REMOVED: 'project_member_removed',
  PROJECT_UPDATED: 'project_updated',
  STATUS_REQUEST_CREATED: 'status_request_created',
  STATUS_REQUEST_RESOLVED: 'status_request_resolved',
  
  // Task-level
  TASK_ASSIGNED: 'task_assigned',
  TASK_ASSIGNMENT_ACCEPTED: 'task_assignment_accepted',
  TASK_ASSIGNMENT_REJECTED: 'task_assignment_rejected',
  TASK_STATUS_CHANGED: 'task_status_changed',
  TASK_COMPLETED: 'task_completed',
  TASK_OVERDUE: 'task_overdue',
  TASK_REVIEW_REJECTED: 'task_review_rejected',
  
  // Comments/Timeline
  PROJECT_COMMENT_ADDED: 'project_comment_added',
}

/**
 * Get user ID from employee ID
 * @param {string} employeeId - Employee ID
 * @param {Object} database - Optional tenant-aware database { User }
 */
async function getUserIdFromEmployee(employeeId, database) {
  const db = await projectDatabase(database)
  const page = await db.list('users', { filters: [projectFilter('employeeId', projectId(employeeId))], limit: 2 })
  if (page.records.length > 1) throw new Error('Ambiguous employee account')
  return page.records[0]?._id
}

/**
 * Get user IDs from multiple employee IDs
 * @param {string[]} employeeIds - Array of Employee IDs
 * @param {Object} database - Optional tenant-aware database { User }
 */
async function getUserIdsFromEmployees(employeeIds, database) {
  const ids = await Promise.all(employeeIds.map(employee => getUserIdFromEmployee(employee, database)))
  return [...new Set(ids.filter(Boolean))]
}

/**
 * Get employee name by ID
 * @param {string} employeeId - Employee ID
 * @param {Object} database - Optional tenant-aware database { Employee }
 */

// ============================================
// PROJECT-LEVEL NOTIFICATIONS
// ============================================

/**
 * Send notification when user is invited to a project
 * @param {Object} project - Project document
 * @param {Object} invitedEmployee - Employee being invited
 * @param {Object} inviterEmployee - Employee sending the invitation
 * @param {Object} database - Optional tenant-aware database { User, Employee, Notification }
 * @param {string} role - Role being invited for ('head' or 'member')
 */
export async function notifyProjectInvitation(project, invitedEmployee, inviterEmployee, database, role = 'member') {
  const userId = await getUserIdFromEmployee(invitedEmployee._id, database)
  if (!userId) return
  
  const inviterName = `${inviterEmployee.firstName} ${inviterEmployee.lastName}`
  const roleLabel = role === 'head' ? 'Project Head' : 'team member'
  
  await sendPushToUser(userId, {
    title: role === 'head' ? 'Project Head Invitation' : 'Project Invitation',
    body: `${inviterName} invited you to join "${project.name}" as ${roleLabel}`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.PROJECT_INVITATION,
    url: `/dashboard/projects/${project._id}?tab=invitation`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      inviterId: inviterEmployee._id.toString(),
      action: 'accept_reject',
      role: role
    },
    database
  })
}

/**
 * Send notification when user accepts project invitation
 * @param {Object} database - Optional tenant-aware database { User, Employee, Notification }
 */
export async function notifyProjectInvitationAccepted(project, acceptedEmployee, notifyUserIds, database) {
  if (!notifyUserIds || notifyUserIds.length === 0) return
  
  const employeeName = `${acceptedEmployee.firstName} ${acceptedEmployee.lastName}`
  
  await sendPushToUsers(notifyUserIds, {
    title: 'Invitation Accepted',
    body: `${employeeName} accepted the invitation to join "${project.name}"`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.PROJECT_INVITATION_ACCEPTED,
    url: `/dashboard/projects/${project._id}`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      acceptedBy: acceptedEmployee._id.toString()
    },
    database
  })
}

/**
 * Send notification when user rejects project invitation
 * @param {Object} database - Optional tenant-aware database { User, Employee, Notification }
 */
export async function notifyProjectInvitationRejected(project, rejectedEmployee, notifyUserIds, reason, database) {
  if (!notifyUserIds || notifyUserIds.length === 0) return
  
  const employeeName = `${rejectedEmployee.firstName} ${rejectedEmployee.lastName}`
  
  await sendPushToUsers(notifyUserIds, {
    title: 'Invitation Rejected',
    body: `${employeeName} declined the invitation to join "${project.name}"${reason ? `: ${reason}` : ''}`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.PROJECT_INVITATION_REJECTED,
    url: `/dashboard/projects/${project._id}`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      rejectedBy: rejectedEmployee._id.toString(),
      reason
    },
    database
  })
}

/**
 * Send notification when project completion is requested
 * @param {Object} database - Optional tenant-aware database { User, Employee, Notification }
 */
export async function notifyProjectCompletionRequested(project, requesterEmployee, database) {
  const projectHeadUserId = await getUserIdFromEmployee(project.projectHead, database)
  if (!projectHeadUserId) return
  
  const requesterName = `${requesterEmployee.firstName} ${requesterEmployee.lastName}`
  
  await sendPushToUser(projectHeadUserId, {
    title: 'Completion Approval Needed',
    body: `${requesterName} marked "${project.name}" as ready for completion approval`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.PROJECT_COMPLETION_REQUESTED,
    url: `/dashboard/projects/${project._id}?tab=approval`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      requestedBy: requesterEmployee._id.toString()
    },
    database
  })
}

/**
 * Send notification when project is approved
 * @param {Object} database - Optional tenant-aware database { User, Employee, Notification }
 */
export async function notifyProjectApproved(project, approverEmployee, memberUserIds, remark, database) {
  if (!memberUserIds || memberUserIds.length === 0) return
  
  const approverName = `${approverEmployee.firstName} ${approverEmployee.lastName}`
  
  await sendPushToUsers(memberUserIds, {
    title: 'Project Approved! 🎉',
    body: `"${project.name}" has been approved by ${approverName}${remark ? `: ${remark}` : ''}`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.PROJECT_APPROVED,
    url: `/dashboard/projects/${project._id}`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      approvedBy: approverEmployee._id.toString(),
      remark
    },
    database
  })
}

/**
 * Send notification when project completion is rejected
 * @param {Object} database - Optional tenant-aware database { User, Employee, Notification }
 */
export async function notifyProjectRejected(project, rejectorEmployee, memberUserIds, remark, database) {
  if (!memberUserIds || memberUserIds.length === 0) return
  
  const rejectorName = `${rejectorEmployee.firstName} ${rejectorEmployee.lastName}`
  
  await sendPushToUsers(memberUserIds, {
    title: 'Project Completion Rejected',
    body: `Completion of "${project.name}" was rejected by ${rejectorName}${remark ? `: ${remark}` : ''}`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.PROJECT_REJECTED,
    url: `/dashboard/projects/${project._id}`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      rejectedBy: rejectorEmployee._id.toString(),
      remark
    },
    database
  })
}

/**
 * Send notification to project owner(s) when a member requests a new status
 */
export async function notifyStatusRequestCreated(project, requesterEmployee, statusName, database) {
  const requesterEmployeeId = requesterEmployee?._id ? projectId(requesterEmployee._id) : null
  const requesterUserId = requesterEmployeeId ? await getUserIdFromEmployee(requesterEmployeeId, database) : null
  const headEmployeeIds = [...new Set([project.projectHead, ...(project.projectHeads || [])].filter(Boolean).map(projectId))]
    .filter(employeeId => !requesterEmployeeId || employeeId !== requesterEmployeeId)
  const headUserIds = (await getUserIdsFromEmployees(headEmployeeIds, database))
    .filter(userId => !requesterUserId || userId !== requesterUserId)
  if (!headUserIds.length) return
  const requesterName = `${requesterEmployee.firstName} ${requesterEmployee.lastName}`
  await sendPushToUsers(headUserIds, {
    title: 'New Status Request',
    body: `${requesterName} requested a new status "${statusName}" in "${project.name}"`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.STATUS_REQUEST_CREATED,
    url: `/dashboard/projects/${project._id}?tab=status-requests`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      statusName,
      requestedBy: requesterEmployee._id.toString()
    },
    database
  })
}

/**
 * Send notification to the requester when their status request is approved or rejected
 */
export async function notifyStatusRequestResolved(project, requestorEmployee, statusName, approved, responseNote, database) {
  if (!requestorEmployee) return
  const requestorUserId = await getUserIdFromEmployee(requestorEmployee._id, database)
  if (!requestorUserId) return
  await sendPushToUser(requestorUserId, {
    title: approved ? 'Status Request Approved' : 'Status Request Rejected',
    body: approved
      ? `Your request to add "${statusName}" in "${project.name}" was approved`
      : `Your request to add "${statusName}" in "${project.name}" was rejected${responseNote ? `: ${responseNote}` : ''}`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.STATUS_REQUEST_RESOLVED,
    url: `/dashboard/projects/${project._id}?tab=status-requests`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      statusName,
      approved,
      responseNote
    },
    database
  })
}

/**
 * Send notification when member is added to project
 * @param {Object} database - Optional tenant-aware database { User, Employee, Notification }
 */
export async function notifyMemberAdded(project, addedEmployee, adderEmployee, database) {
  const userId = await getUserIdFromEmployee(addedEmployee._id, database)
  if (!userId) return
  
  const adderName = `${adderEmployee.firstName} ${adderEmployee.lastName}`
  
  await sendPushToUser(userId, {
    title: 'Added to Project',
    body: `${adderName} added you to "${project.name}"`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.PROJECT_MEMBER_ADDED,
    url: `/dashboard/projects/${project._id}`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      addedBy: adderEmployee._id.toString()
    },
    database
  })
}

/**
 * Send notification when member is removed from project
 * @param {Object} database - Optional tenant-aware database { User, Employee, Notification }
 */
export async function notifyMemberRemoved(project, removedEmployee, removerEmployee, database) {
  const userId = await getUserIdFromEmployee(removedEmployee._id, database)
  if (!userId) return
  
  const removerName = `${removerEmployee.firstName} ${removerEmployee.lastName}`
  
  await sendPushToUser(userId, {
    title: 'Removed from Project',
    body: `${removerName} removed you from "${project.name}"`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.PROJECT_MEMBER_REMOVED,
    url: `/dashboard/projects`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      removedBy: removerEmployee._id.toString()
    },
    database
  })
}

// ============================================
// TASK-LEVEL NOTIFICATIONS
// ============================================

/**
 * Send notification when task is assigned
 */
export async function notifyTaskAssigned(project, task, assigneeEmployee, assignerEmployee, database) {
  const userId = await getUserIdFromEmployee(assigneeEmployee._id, database)
  if (!userId) return
  
  const assignerName = `${assignerEmployee.firstName} ${assignerEmployee.lastName}`
  
  await sendPushToUser(userId, {
    title: 'New Task Assigned',
    body: `${assignerName} assigned you "${task.title}" in "${project.name}"`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.TASK_ASSIGNED,
    url: `/dashboard/projects/${project._id}?task=${task._id}`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      taskId: task._id.toString(),
      taskTitle: task.title,
      assignedBy: assignerEmployee._id.toString()
    },
    database
  })
}

/**
 * Send notification when task assignment is accepted
 */
export async function notifyTaskAssignmentAccepted(project, task, assigneeEmployee, notifyUserIds, database) {
  if (!notifyUserIds || notifyUserIds.length === 0) return
  
  const assigneeName = `${assigneeEmployee.firstName} ${assigneeEmployee.lastName}`
  
  await sendPushToUsers(notifyUserIds, {
    title: 'Task Accepted',
    body: `${assigneeName} accepted task "${task.title}" in "${project.name}"`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.TASK_ASSIGNMENT_ACCEPTED,
    url: `/dashboard/projects/${project._id}?task=${task._id}`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      taskId: task._id.toString(),
      taskTitle: task.title,
      acceptedBy: assigneeEmployee._id.toString()
    },
    database
  })
}

/**
 * Send notification when task assignment is rejected
 */
export async function notifyTaskAssignmentRejected(project, task, assigneeEmployee, notifyUserIds, reason, database) {
  if (!notifyUserIds || notifyUserIds.length === 0) return
  
  const assigneeName = `${assigneeEmployee.firstName} ${assigneeEmployee.lastName}`
  
  await sendPushToUsers(notifyUserIds, {
    title: 'Task Rejected',
    body: `${assigneeName} rejected task "${task.title}"${reason ? `: ${reason}` : ''}`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.TASK_ASSIGNMENT_REJECTED,
    url: `/dashboard/projects/${project._id}?task=${task._id}`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      taskId: task._id.toString(),
      taskTitle: task.title,
      rejectedBy: assigneeEmployee._id.toString(),
      reason
    },
    database
  })
}

/**
 * Send notification when task status changes
 */
export async function notifyTaskStatusChanged(project, task, changerEmployee, notifyUserIds, oldStatus, newStatus, database) {
  if (!notifyUserIds || notifyUserIds.length === 0) return
  
  const changerName = `${changerEmployee.firstName} ${changerEmployee.lastName}`
  
  const statusLabels = {
    'todo': 'To Do',
    'in-progress': 'In Progress',
    'review': 'In Review',
    'completed': 'Completed',
    'rejected': 'Rejected',
    'blocked': 'Blocked'
  }
  
  await sendPushToUsers(notifyUserIds, {
    title: 'Task Status Updated',
    body: `${changerName} moved "${task.title}" to ${statusLabels[newStatus] || newStatus}`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.TASK_STATUS_CHANGED,
    url: `/dashboard/projects/${project._id}?task=${task._id}`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      taskId: task._id.toString(),
      taskTitle: task.title,
      changedBy: changerEmployee._id.toString(),
      oldStatus,
      newStatus
    },
    database
  })
}

/**
 * Send notification for overdue tasks
 */
export async function notifyTaskOverdue(project, task, assigneeUserIds, database) {
  if (!assigneeUserIds || assigneeUserIds.length === 0) return
  
  await sendPushToUsers(assigneeUserIds, {
    title: 'Task Overdue ⚠️',
    body: `Task "${task.title}" in "${project.name}" is now overdue`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.TASK_OVERDUE,
    url: `/dashboard/projects/${project._id}?task=${task._id}`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      taskId: task._id.toString(),
      taskTitle: task.title,
      dueDate: task.dueDate?.toISOString()
    },
    database
  })
}

/**
 * Send notification when task review is rejected by project head
 */
export async function notifyTaskReviewRejected(project, task, rejectorEmployee, assigneeUserIds, reason, subtasksUnmarked = [], database) {
  if (!assigneeUserIds || assigneeUserIds.length === 0) return
  
  const rejectorName = `${rejectorEmployee.firstName} ${rejectorEmployee.lastName}`
  
  let body = `${rejectorName} rejected your task "${task.title}"`
  if (subtasksUnmarked.length > 0) {
    body += ` and marked ${subtasksUnmarked.length} milestone(s) as incomplete`
  }
  if (reason) {
    body += `: ${reason}`
  }
  
  await sendPushToUsers(assigneeUserIds, {
    title: 'Task Rejected ❌',
    body
  }, {
    type: PROJECT_NOTIFICATION_TYPES.TASK_REVIEW_REJECTED,
    url: `/dashboard/projects/${project._id}?task=${task._id}`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      taskId: task._id.toString(),
      taskTitle: task.title,
      rejectedBy: rejectorEmployee._id.toString(),
      reason,
      subtasksUnmarked
    },
    database
  })
}

// ============================================
// COMMENT NOTIFICATIONS
// ============================================

/**
 * Send notification when comment is added
 */
export async function notifyCommentAdded(project, commenterEmployee, notifyUserIds, commentPreview, database) {
  if (!notifyUserIds || notifyUserIds.length === 0) return
  
  const commenterName = `${commenterEmployee.firstName} ${commenterEmployee.lastName}`
  const preview = commentPreview.length > 50 ? commentPreview.substring(0, 50) + '...' : commentPreview
  
  await sendPushToUsers(notifyUserIds, {
    title: 'New Comment',
    body: `${commenterName} on "${project.name}": ${preview}`
  }, {
    type: PROJECT_NOTIFICATION_TYPES.PROJECT_COMMENT_ADDED,
    url: `/dashboard/projects/${project._id}?tab=timeline`,
    data: {
      projectId: project._id.toString(),
      projectName: project.name,
      commentedBy: commenterEmployee._id.toString()
    },
    database
  })
}

/**
 * Helper to get all accepted member user IDs for a project
 * @param {string} projectId - Project ID
 * @param {string|null} excludeEmployeeId - Employee ID to exclude
 * @param {Object} database - Optional tenant-aware database { ProjectMember, User }
 */
export async function getProjectMemberUserIds(projectId, excludeEmployeeId = null, database) {
  const db = await projectDatabase(database)
  const members = await projectRows(db, 'projectmembers', [projectFilter('project', String(projectId)), projectFilter('invitationStatus', 'accepted')])
  return getUserIdsFromEmployees(members.filter(member => String(member.user) !== String(excludeEmployeeId)).map(member => member.user), db)
}
