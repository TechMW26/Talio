import { after, NextResponse } from 'next/server'
import { taskAuth, taskHandler, taskInput } from './tasks.server'
import { projectId as id, projectRows, projectFilter as f, projectFailure as fail, populateTask, newProjectRecordId } from './projects.server'
import { projectHeads } from './projectDetails.server'
import { hasDepartmentAuthority } from './hierarchyAuth'
import { calculateCompletionPercentage, checkProjectAccess } from './projectService'
import { notifyTaskStatusChanged, getProjectMemberUserIds } from './projectNotifications'
import { queueTaskStatusChangedEmailNotifications } from './projectEmailNotifications'
import { emitTaskUpdate } from './realtimeEvents'
import { getBoardTaskStatuses, getProjectTaskStatuses, SYSTEM_STATUS_KEYS } from './taskStatusConfig'

export function taskAuthority(user, task, project, assignments) {
  const employeeId = id(user.employeeId), assignment = assignments.find(row => id(row.user) === employeeId && row.assignmentStatus !== 'rejected')
  const admin = user.role === 'admin', creator = id(task.createdBy) === employeeId, assigner = id(task.assignedBy) === employeeId
  const head = project ? projectHeads(project).includes(employeeId) : false
  const department = project?.department ? hasDepartmentAuthority(user, id(project.department)) : false
  const team = project ? (user.teamLeaderOf || []).some(value => (project.assignedTeams || []).map(id).includes(id(value))) : false
  const accepted = assignment?.assignmentStatus === 'accepted'
  return { employeeId, assignment, admin, creator, assigner, head, department, team, accepted,
    update: admin || creator || accepted || (project ? head || department || team : assigner),
    status: admin || accepted || (project ? head || department || team : creator || assigner),
    complete: admin || (project ? head || department : creator || assigner),
    delete: admin || (project ? head || department : creator || assigner) }
}
export async function readTaskContext(database, actor, taskId, projectId, { allowProject = false } = {}) {
  const task = await database.get('tasks', taskId)
  if (!task || task.deletedAt || (projectId && id(task.project) !== projectId)) fail('Task not found', 404)
  if (!projectId && task.project && !allowProject) fail('This task belongs to a project. Use the project task API instead.')
  const project = task.project ? await database.get('projects', id(task.project)) : null
  if (task.project && (!project || project.deletedAt)) fail('Project not found', 404)
  const assignments = await projectRows(database, 'taskassignees', [f('task', taskId)])
  return { task, project, assignments, authority: taskAuthority(actor, task, project, assignments) }
}
export async function transactionTaskContext(tx, actor, taskId, projectId) {
  const assignments = await tx.list('taskassignees', { filters: [f('task', taskId)], limit: 1000, requireComplete: true })
  const task = await tx.get('tasks', taskId), user = await tx.get('users', id(actor._id || actor.userId))
  if (!user?.isActive || id(user.employeeId) !== id(actor.employeeId)) fail('Account access changed', 403)
  if (!task || task.deletedAt || (projectId && id(task.project) !== projectId)) fail('Task not found', 404)
  if (!projectId && task.project) fail('This task belongs to a project. Use the project task API instead.')
  const project = task.project ? await tx.get('projects', id(task.project)) : null
  if (task.project && (!project || project.deletedAt)) fail('Project not found', 404)
  return { task, project, assignments: assignments.records, authority: taskAuthority(user, task, project, assignments.records), user }
}
const event = (task, employee, type, description, metadata = {}) => ({ _id: newProjectRecordId(), project: id(task.project), type, createdBy: employee, relatedTask: task._id, description, metadata, createdAt: new Date(), updatedAt: new Date() })
export const getTaskDetails = taskHandler(async (request, { projectId, taskId }) => {
  const auth = await taskAuth(request), { database } = auth, context = await readTaskContext(database, auth.user, taskId, projectId, { allowProject: true }), { task, project, authority } = context
  const membershipAccess = project ? (await checkProjectAccess(project._id, authority.employeeId, 'view', database)).hasAccess : false
  if (!authority.update && !authority.assignment && !membershipAccess && auth.user.role !== 'hr') fail('Access denied', 403)
  const data = await populateTask(database, task)
  if (projectId) data.subTasks = (await projectRows(database, 'tasks', [f('parentTask', taskId)])).filter(row => !row.deletedAt && id(row.project) === projectId).map(row => ({ _id: row._id, title: row.title, status: row.status, priority: row.priority, dueDate: row.dueDate }))
  if (task.parentTask) { const parent = await database.get('tasks', id(task.parentTask)); data.parentTask = parent ? { _id: parent._id, title: parent.title, status: parent.status } : null }
  return NextResponse.json({ success: true, data: { ...data, isAssignee: Boolean(authority.assignment), userAssignmentStatus: authority.assignment?.assignmentStatus, isCreator: authority.creator, isProjectHead: authority.head } })
})
function updateFields(task, input, authority, assignments) {
  // Only re-check the date pair when this request changes a date. A status
  // change must not fail because of dates saved earlier (e.g. at acceptance).
  const sameDate = (a, b) => (a ? +new Date(a) : null) === (b ? +new Date(b) : null)
  const checkDates = !input.quickStart && ['startDate', 'dueDate'].some(key => input[key] !== undefined && !sameDate(input[key], task[key]))
  const values = taskInput({ ...task, ...input, subtasks: [], attachments: [] }, authority.employeeId, { checkDates }), updates = {}
  for (const key of ['title', 'description', 'priority', 'startDate', 'dueDate', 'tags', 'estimatedHours']) if (input[key] !== undefined) updates[key] = values[key]
  for (const key of ['actualHours', 'order']) if (input[key] !== undefined) { if (!Number.isFinite(input[key]) || input[key] < 0) fail(`Invalid ${key}`); updates[key] = input[key] }
  if (input.subtasks !== undefined) {
    if (!Array.isArray(input.subtasks) || input.subtasks.length > 500) fail('Invalid milestone list')
    const seen = new Set()
    updates.subtasks = input.subtasks.map((subtask, order) => {
      const old = (task.subtasks || []).find(row => id(row) === id(subtask._id)), fresh = !subtask._id || subtask.isNew || String(subtask._id).startsWith('new-')
      if (!old && !fresh) fail('Milestone not found', 409)
      const completed = subtask.completed === undefined ? Boolean(old?.completed) : subtask.completed
      if (typeof completed !== 'boolean') fail('Invalid completion flag')
      if (completed !== Boolean(old?.completed) && assignments.filter(row => row.assignmentStatus === 'accepted').length > 1 && !authority.complete) fail('Use the milestone completion action so all assignees can confirm completion', 409)
      const normalized = taskInput({ title: task.title, subtasks: [subtask] }, authority.employeeId).subtasks[0]
      const result = { ...normalized, ...old, title: normalized.title, estimatedDays: normalized.estimatedDays, estimatedHours: normalized.estimatedHours, _id: old?._id || normalized._id, order: Number.isFinite(subtask.order) ? subtask.order : order, completed }
      if (seen.has(result._id)) fail('Duplicate milestone ID'); seen.add(result._id)
      if (completed !== Boolean(old?.completed)) Object.assign(result, { completedAt: completed ? new Date() : null, completedBy: completed ? authority.employeeId : null, acceptedBy: completed ? [authority.employeeId] : [], pendingAcceptance: false })
      return result
    })
    updates.progressPercentage = updates.subtasks.length ? Math.round(updates.subtasks.filter(row => row.completed).length / updates.subtasks.length * 100) : 0
  }
  return updates
}
// Apply only the selected IDs to the current transaction snapshot. Never replace
// comments, previous sign-offs or estimates with a stale copy from the board.
function milestoneMove(task, project, assignments, authority, input, now) {
  const { fromStatus, updatedAt, completedIds, skipReason = '' } = input.milestoneMove || {}
  const rows = task.subtasks || []
  if (!rows.length || fromStatus !== task.status || input.status === task.status ||
      (updatedAt && +new Date(updatedAt) !== +new Date(task.updatedAt))) {
    fail('This task has changed. Refresh the board and try again.', 409)
  }
  if (!getBoardTaskStatuses(project).some(row => row.key === input.status) || input.subtasks !== undefined) fail('Invalid board move')
  const accepted = assignments.filter(row => row.assignmentStatus === 'accepted')
  if (!accepted.length && assignments.some(row => row.assignmentStatus === 'pending')) fail('Accept the task before moving it.', 409)
  if (!Array.isArray(completedIds) || completedIds.length > rows.length || completedIds.some(value => typeof value !== 'string' || !value) || new Set(completedIds).size !== completedIds.length ||
      typeof skipReason !== 'string' || skipReason.length > 500) fail('Invalid milestone selection')
  const selected = new Set(completedIds)
  const reason = skipReason.trim()
  const final = ['review', 'completed'].includes(input.status)
  if (reason && (selected.size || final)) fail('Skip is only available when moving unfinished work without marking milestones.')
  if (!selected.size && !reason && rows.some(row => !row.completed && !row.pendingAcceptance)) fail('Select a milestone or enter a reason to skip.')
  const subtasks = rows.map(row => {
    if (!selected.delete(id(row))) return row
    if (row.completed || row.pendingAcceptance) fail('Milestone already recorded. Refresh the board.', 409)
    return { ...row, completed: accepted.length <= 1, pendingAcceptance: accepted.length > 1,
      completedAt: now, completedBy: authority.employeeId, acceptedBy: [authority.employeeId], rejectedBy: [] }
  })
  if (selected.size) fail('Milestone not found. Refresh the board.', 409)
  if (final && subtasks.some(row => !row.completed && !row.pendingAcceptance)) fail('Finish all milestones before review or completion.')
  const done = subtasks.filter(row => row.completed && !row.pendingAcceptance).length
  const progressPercentage = done === rows.length ? 100 : Math.min(99, Math.round(done / rows.length * 100))
  return { subtasks, progressPercentage, lastMilestoneMove: { fromStatus, requestedStatus: input.status, completedIds, reason, by: authority.employeeId, at: now } }
}
export async function updateNativeTask(database, actor, taskId, projectId, input) {
  return database.transaction(async tx => {
    const pending = projectId ? await tx.list('projectapprovalrequests', { filters: [f('relatedTask', taskId), f('type', 'task_review'), f('status', 'pending')], limit: 100, requireComplete: true }) : { records: [] }
    const { task, project, assignments, authority } = await transactionTaskContext(tx, actor, taskId, projectId)
    if (input.quickStart && (!authority.accepted || task.status !== 'todo')) fail('Only the accepted assignee can start a task in todo status', 409)
    if (!authority.update) fail('You do not have permission to update this task', 403)
    const now = new Date(), oldStatus = task.status
    const updates = input.milestoneMove !== undefined
      ? milestoneMove(task, project, assignments, authority, input, now)
      : updateFields(task, input, authority, assignments)
    if (input.status !== undefined && input.status !== oldStatus) {
      const allowedStatuses = project ? getProjectTaskStatuses(project).map(s => s.key) : SYSTEM_STATUS_KEYS
      if (!allowedStatuses.includes(input.status)) fail('Invalid task status')
      if (!authority.status) fail('Only the accepted assignee or project authority can update task status', 403)
      const progress = task.subtasks?.length ? task.subtasks.filter(row => row.completed).length / task.subtasks.length * 100 : 0
      if (project && ['review', 'completed-pending-approval'].includes(oldStatus) && (progress === 100 || pending.records.length) && !authority.complete) fail('Task is under review; wait for project head approval', 403)
      updates.status = input.status === 'completed' && !authority.complete ? 'review' : project && authority.head && input.status === 'review' ? 'completed' : input.status
      if (updates.lastMilestoneMove && ['review', 'completed'].includes(input.status)) {
        if (updates.subtasks.some(row => row.pendingAcceptance)) updates.status = 'in-progress'
        else if (!project) updates.status = input.status
      }
      if (['review', 'completed', 'completed-pending-approval'].includes(updates.status) &&
          (updates.subtasks || task.subtasks)?.some(row => !row.completed || row.pendingAcceptance)) {
        fail('Finish all milestones before review or completion.', 409)
      }
      if (updates.lastMilestoneMove && updates.status !== 'completed') updates.completedAt = null
      if (updates.status === 'completed') updates.completedAt = now
      if (project && updates.status === 'review' && !authority.complete && !pending.records.length) await tx.create('projectapprovalrequests', { _id: newProjectRecordId(), project: projectId, type: 'task_review', status: 'pending', requestedBy: authority.employeeId, relatedTask: taskId, reason: `Task "${task.title}" submitted for review`, metadata: { taskTitle: task.title, taskPriority: task.priority, submittedBy: authority.employeeId }, createdAt: now, updatedAt: now })
      if (project && updates.status === 'completed' && authority.complete) for (const approval of pending.records) await tx.replace('projectapprovalrequests', { ...approval, status: 'approved', respondedBy: authority.employeeId, respondedAt: now, updatedAt: now })
      if (project && updates.lastMilestoneMove && authority.complete && !['review', 'completed'].includes(updates.status)) {
        for (const approval of pending.records) await tx.replace('projectapprovalrequests', { ...approval, status: 'rejected', respondedBy: authority.employeeId, respondedAt: now, responseNote: 'Task moved back to the board', updatedAt: now })
      }
    }
    const next = { ...task, ...updates, updatedAt: now }
    await tx.replace('tasks', next)
    const reason = updates.lastMilestoneMove?.reason ?? (typeof input.statusChangeReason === 'string' ? input.statusChangeReason.slice(0, 2000) : null)
    if (project) await tx.create('projecttimelineevents', event(task, authority.employeeId, oldStatus !== next.status ? 'task_status_changed' : 'task_updated', oldStatus !== next.status ? `Task "${task.title}" status changed from ${oldStatus} to ${next.status}` : `Task "${next.title}" updated`, { oldStatus, newStatus: next.status, reason, ...(updates.lastMilestoneMove && { completedIds: updates.lastMilestoneMove.completedIds }) }))
    return { task: next, oldStatus, project, assignments, employeeId: authority.employeeId }
  }, { maxWrites: 200 })
}
export const updateTaskDetails = taskHandler(async (request, { projectId, taskId }) => {
  const auth = await taskAuth(request), result = await updateNativeTask(auth.database, auth.user, taskId, projectId, await request.json()), { database } = auth
  if (projectId) {
    await calculateCompletionPercentage(projectId, database)
    if (result.oldStatus !== result.task.status) try { await queueTaskStatusChangedEmailNotifications({ projectId, taskId, oldStatus: result.oldStatus, newStatus: result.task.status, changedByEmployeeId: result.employeeId, triggeredByUserId: auth.user._id || auth.user.userId, eventTimestamp: result.task.updatedAt, database }) } catch (error) { console.error('Task status email queue failed:', error.message) }
    after(async () => {
      try {
        const users = await getProjectMemberUserIds(projectId, result.employeeId, database)
        emitTaskUpdate(result.task, users, { action: 'update', statusChanged: result.oldStatus !== result.task.status, oldStatus: result.oldStatus, newStatus: result.task.status })
        if (result.oldStatus !== result.task.status) await notifyTaskStatusChanged(result.project, result.task, await database.get('employees', result.employeeId), users, result.oldStatus, result.task.status, database)
      } catch (error) { console.error('Task update notification failed:', error.message) }
    })
  }
  return NextResponse.json({ success: true, message: 'Task updated successfully', data: await populateTask(database, result.task) })
})
export const deleteTaskDetails = taskHandler(async (request, { projectId, taskId }) => {
  const auth = await taskAuth(request), reason = new URL(request.url).searchParams.get('reason') || 'No reason provided'
  const result = await auth.database.transaction(async tx => {
    const { task, project, authority } = await transactionTaskContext(tx, auth.user, taskId, projectId)
    if (!authority.delete && !authority.creator && !authority.accepted) fail('You do not have permission to request deletion of this task', 403)
    if (!authority.delete && task.deletionRequest?.status === 'pending') fail('A deletion request is already pending for this task', 409)
    const next = authority.delete ? { ...task, status: 'archived', deletedAt: new Date(), deletedBy: authority.employeeId, updatedAt: new Date() } : { ...task, deletionRequest: { status: 'pending', requestedBy: authority.employeeId, requestedAt: new Date(), reason: reason.slice(0, 2000) }, updatedAt: new Date() }
    await tx.replace('tasks', next)
    if (project) await tx.create('projecttimelineevents', event(task, authority.employeeId, authority.delete ? 'task_deleted' : 'task_deletion_requested', authority.delete ? `Task "${task.title}" was archived` : `Deletion requested for task "${task.title}"`, { taskTitle: task.title, reason }))
    return { archived: authority.delete }
  })
  if (projectId && result.archived) await calculateCompletionPercentage(projectId, auth.database)
  return NextResponse.json({ success: true, message: result.archived ? 'Task deleted successfully; data retained in archive' : `Deletion request submitted. Awaiting approval from ${projectId ? 'project head' : 'task creator'}.` })
})
