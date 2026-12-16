import { after, NextResponse } from 'next/server'
import { taskAuth, taskHandler } from './tasks.server'
import { emitEvent, EVENTS } from './eventBus'
import { projectId as id, projectFailure as fail, projectFilter as f, projectRows, projectRecords, projectMembership, populateTask, newProjectRecordId, employeeSummary } from './projects.server'
import { projectHeads } from './projectDetails.server'
import { calculateCompletionPercentage, checkProjectAccess } from './projectService'
import { queueTaskStatusChangedEmailNotifications, queueProjectStatusChangedEmailNotifications } from './projectEmailNotifications'
import { notifyTaskReviewRejected, notifyStatusRequestCreated, notifyStatusRequestResolved } from './projectNotifications'

export const listProjectApprovals = taskHandler(async request => {
  const auth = await taskAuth(request), { database } = auth, employeeId = id(auth.user.employeeId), params = new URL(request.url).searchParams, status = params.get('status') || 'pending', type = params.get('type')
  const projects = auth.user.role === 'admin' ? await projectRows(database, 'projects', []) : [...await projectRows(database, 'projects', [f('projectHead', employeeId)]), ...await projectRows(database, 'projects', [f('projectHeads', employeeId, 'array-contains')])]
  const map = new Map(projects.filter(row => !row.deletedAt && row.status !== 'archived').map(row => [id(row), row])), all = []
  // Both stores have their own mutation contracts. Only query projects this reviewer manages.
  const ids = [...map.keys()]
  for (let index = 0; index < ids.length; index += 30) {
    const scope = [f('project', ids.slice(index, index + 30), 'in')]
    const [requests, completions] = await Promise.all([
      projectRows(database, 'projectapprovalrequests', scope),
      projectRows(database, 'projectcompletionapprovals', scope),
    ])
    all.push(...requests.map(row => ({ ...row, source: 'request' })))
    all.push(...completions.map(row => ({
      ...row, source: 'completion', type: 'project_completion', reason: row.requestRemark,
      reviewedBy: row.respondedBy, reviewedAt: row.respondedAt, reviewerComment: row.responseRemark,
    })))
  }
  const stats = { pending: 0, approved: 0, rejected: 0 }, typeStats = {}
  const visible = all.filter(row => {
    if (!map.has(id(row.project)) || row.type === 'status_creation' || !Object.hasOwn(stats, row.status)) return false
    stats[row.status]++
    if (status !== 'all' && row.status !== status) return false
    typeStats[row.type] = (typeStats[row.type] || 0) + 1
    return !type || type === 'all' || row.type === type
  })
  const [tasks, employees] = await Promise.all([
    projectRecords(database, 'tasks', visible.map(row => row.relatedTask)),
    projectRecords(database, 'employees', visible.flatMap(row => [row.requestedBy, row.reviewedBy || row.respondedBy, row.relatedMember])),
  ])
  const byTask = new Map(tasks.map(task => [id(task), task]))
  const people = new Map(employees.map(person => [id(person), employeeSummary(person)]))
  const data = visible.map(row => {
    const project = map.get(id(row.project)), task = byTask.get(id(row.relatedTask))
    const matched = task && id(task.project) === id(project) && (!task.deletedAt || row.status !== 'pending')
    return {
      ...row,
      project: { _id: project._id, name: project.name, status: project.status, endDate: project.endDate,
        ...(row.type === 'project_completion' && { description: project.description, completionPercentage: project.completionPercentage, attachments: project.attachments }) },
      requestedBy: people.get(id(row.requestedBy)) || null,
      reviewedBy: people.get(id(row.reviewedBy || row.respondedBy)) || null,
      reviewedAt: row.reviewedAt || row.respondedAt, reviewerComment: row.reviewerComment || row.responseRemark,
      relatedMember: people.get(id(row.relatedMember)) || null,
      relatedTask: matched ? { _id: task._id, title: task.title, status: task.status, priority: task.priority,
        deleted: Boolean(task.deletedAt), attachmentCount: task.attachments?.length || 0 } : null,
    }
  })
  data.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
  return NextResponse.json({ success: true, data, stats, typeStats }, { headers: { 'Cache-Control': 'private, no-store' } })
})

async function taskDiscussion(database, user, project, task) {
  // Review authority does not grant access to a project's private notes or internal events.
  if (!['admin', 'hr'].includes(user.role)) {
    const membership = await projectMembership(database, project, user.employeeId)
    if (!membership || membership.invitationStatus !== 'accepted') return { notes: [], comments: [] }
  }
  const scope = [f('project', id(project)), f('relatedTask', id(task))]
  const [teamNotes, events] = await Promise.all([
    projectRows(database, 'projectnotes', [...scope, f('visibility', 'team')]),
    database.list('projecttimelineevents', {
      filters: [...scope, f('type', 'comment_added')],
      orderBy: [{ field: 'createdAt', direction: 'desc' }], limit: 10,
    }),
  ])
  const notes = teamNotes.filter(note => !note.isArchived)
    .map(({ _id, title, content, createdAt }) => ({ _id, title, content, createdAt }))
    .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
  const visible = events.records.filter(event => !event.isInternal && !event.deletedAt && event.commentContent)
  const authors = await projectRecords(database, 'employees', visible.map(event => event.createdBy))
  const comments = visible.map(({ _id, createdBy, createdAt, commentContent }) => {
    const author = authors.find(person => id(person) === id(createdBy))
    return { _id, createdAt, text: commentContent, author: { firstName: author?.firstName, lastName: author?.lastName } }
  })
  return { notes, comments }
}

// Load evidence only for the selected request. Never accept a client-supplied task or project ID.
export const getApprovalTask = taskHandler(async (request, { requestId }) => {
  const { database, user } = await taskAuth(request)
  const approval = await database.get('projectapprovalrequests', requestId)
  if (!approval?.relatedTask || !approval.type?.startsWith('task_')) fail('Task request not found', 404)
  const project = await database.get('projects', id(approval.project))
  if (!project || project.deletedAt || project.status === 'archived') fail('Project not found', 404)
  if (user.role !== 'admin' && !projectHeads(project).includes(id(user.employeeId))) fail('Access denied', 403)
  const task = await database.get('tasks', id(approval.relatedTask))
  if (!task || task.deletedAt || id(task.project) !== id(project)) fail('Task not found in this project', 404)
  const [details, reviews, discussion] = await Promise.all([
    populateTask(database, task),
    projectRows(database, 'projectapprovalrequests', [f('relatedTask', id(task))]),
    taskDiscussion(database, user, project, task),
  ])
  const history = reviews.filter(row => id(row.project) === id(project) && id(row) !== requestId &&
    ['approved', 'rejected'].includes(row.status) && +new Date(row.createdAt) <= +new Date(approval.createdAt))
    .map(row => ({ _id: row._id, status: row.status, type: row.type, date: row.reviewedAt || row.respondedAt || row.updatedAt, comment: row.reviewerComment || row.responseRemark }))
    .sort((a, b) => +new Date(b.date) - +new Date(a.date))
  const { _id, title, description, priority, dueDate, status, updatedAt, estimatedHours, assignees,
    subtasks, attachments, lastMilestoneMove, lastRejectionReason } = details
  return NextResponse.json({
    success: true, requestId, requestStatus: approval.status, history,
    data: { _id, title, description, priority, dueDate, status, updatedAt, estimatedHours, assignees,
      subtasks, attachments, lastMilestoneMove, lastRejectionReason, ...discussion },
  }, { headers: { 'Cache-Control': 'private, no-store' } })
})
export const requestStatusCreation = taskHandler(async request => {
  const auth = await taskAuth(request), { database } = auth, employeeId = id(auth.user.employeeId)
  const { projectId, statusName, reason, position } = await request.json()
  const name = String(statusName || '').trim().slice(0, 60), rationale = String(reason || '').trim().slice(0, 2000)
  if (!projectId || !name || !rationale) fail('Status name and reason are required')
  const project = await database.get('projects', id(projectId))
  if (!project || project.deletedAt) fail('Project not found', 404)
  const { hasAccess } = await checkProjectAccess(id(projectId), employeeId, 'participate', database)
  if (!hasAccess && auth.user.role !== 'admin') fail('Only accepted project members can request a new status', 403)
  const requester = await database.get('employees', employeeId)
  if (!requester) fail('Employee not found', 404)
  // Requested board position: key of the status that should sit immediately AFTER
  // the new one (null/omitted → before "completed"). "completed" is fixed last.
  const positionKey = position ? String(position).trim().slice(0, 60) : null
  const approval = await database.create('projectapprovalrequests', { _id: newProjectRecordId(), project: id(projectId), type: 'status_creation', status: 'pending', requestedBy: employeeId, reason: rationale, metadata: { statusName: name, position: positionKey }, createdAt: new Date(), updatedAt: new Date() })
  await database.create('projecttimelineevents', { _id: newProjectRecordId(), project: id(projectId), type: 'status_request_created', createdBy: employeeId, description: `${requester.firstName} ${requester.lastName} requested a new status "${name}"${positionKey ? ` before "${positionKey}"` : ''}`, metadata: { statusName: name, reason: rationale, position: positionKey }, isInternal: false, createdAt: new Date(), updatedAt: new Date() })
  after(async () => { try { await notifyStatusRequestCreated(project, requester, name, database) } catch (error) { console.error('Status request notification failed:', error.message) } })
  return NextResponse.json({ success: true, message: 'Status request sent to the project owner', data: approval }, { status: 201 })
})
export async function resolveNativeApproval(database, actor, requestId, input, { taskCompletionOnly = false, cancel = false } = {}) {
  if (!cancel && !['approve', 'reject'].includes(input.action)) fail('Valid action (approve/reject) is required')
  const comment = String(input.comment || '').slice(0, 2000)
  return database.transaction(async tx => {
    const approval = await tx.get('projectapprovalrequests', requestId), user = await tx.get('users', id(actor._id || actor.userId))
    if (!user?.isActive || id(user.employeeId) !== id(actor.employeeId)) fail('Account access changed', 403)
    if (!approval) fail('Request not found', 404)
    if (approval.status !== 'pending') fail('This request has already been processed', 409)
    const project = await tx.get('projects', id(approval.project)), employeeId = id(user.employeeId)
    if (!project || project.deletedAt) fail('Project not found', 404)
    const authority = user.role === 'admin' || projectHeads(project).includes(employeeId)
    if (!authority && !(cancel && id(approval.requestedBy) === employeeId)) fail('Only project heads can approve or reject requests', 403)
    if (taskCompletionOnly && !['task_review', 'task_completion'].includes(approval.type)) fail('This is not a task completion request', 409)
    const isTask = approval.type?.startsWith('task_')
    const task = isTask && approval.relatedTask ? await tx.get('tasks', id(approval.relatedTask)) : null
    if (!cancel && isTask && (!task || task.deletedAt || id(task.project) !== id(project))) fail('Task not found in this project', 404)
    if (!cancel && task && input.expectedTaskUpdatedAt !== undefined &&
        +new Date(task.updatedAt || 0) !== +new Date(input.expectedTaskUpdatedAt)) {
      fail('The task changed while you were reviewing it. Refresh and check the latest details.', 409)
    }
    const now = new Date(), approved = input.action === 'approve'
    const nextApproval = { ...approval, status: cancel ? 'cancelled' : approved ? 'approved' : 'rejected', reviewedBy: employeeId, reviewedAt: now, reviewerComment: comment, updatedAt: now, ...(!cancel && approval.type === 'status_creation' ? { requesterSeenAt: null } : {}) }
    let nextTask = task, nextProject = project, unmarked = []
    if (!cancel) {
      if (!['task_completion', 'task_review', 'task_deletion', 'project_completion', 'status_creation'].includes(approval.type)) fail('Unsupported approval request type', 409)
      if (approval.type === 'project_completion' && approved) nextProject = { ...project, status: 'approved', completedAt: now, updatedAt: now }
      if (task && approved) nextTask = approval.type === 'task_deletion' ? { ...task, status: 'archived', deletedAt: now, deletedBy: employeeId, updatedAt: now } : { ...task, status: 'completed', completedAt: now, updatedAt: now }
      if (task && !approved && ['task_completion', 'task_review'].includes(approval.type)) {
        const selected = input.subtasksToUnmark || []
        if (!Array.isArray(selected) || selected.some(value => !(task.subtasks || []).some(row => id(row) === value))) fail('Invalid milestones to unmark')
        const newStatus = input.newStatus || (taskCompletionOnly ? 'in-progress' : 'rejected')
        if (!['todo', 'in-progress', 'blocked', 'rejected'].includes(newStatus)) fail('Invalid rejection status')
        const subtasks = (task.subtasks || []).map(row => {
          if (!(selected.length ? selected.includes(id(row)) : input.unmarkSubtasks)) return row
          unmarked.push(row.title)
          return { ...row, completed: false, completedAt: null, completedBy: null, pendingAcceptance: false, acceptedBy: [], rejectionComment: String(input.subtaskComments?.[id(row)] || '').slice(0, 2000), rejectedAt: now, rejectedBy: [...(Array.isArray(row.rejectedBy) ? row.rejectedBy : []), { employee: employeeId, reason: comment, rejectedAt: now }] }
        })
        nextTask = { ...task, status: newStatus, completedAt: null, subtasks, progressPercentage: subtasks.length ? Math.round(subtasks.filter(row => row.completed && !row.pendingAcceptance).length / subtasks.length * 100) : 0, lastRejectedAt: now, lastRejectedBy: employeeId, rejectionCount: (task.rejectionCount || 0) + 1, lastRejectionReason: comment, updatedAt: now }
      }
    }
    await tx.replace('projectapprovalrequests', nextApproval)
    if (nextTask !== task) await tx.replace('tasks', nextTask)
    if (nextProject !== project) await tx.replace('projects', nextProject)
    if (!cancel) {
      const statusCreation = approval.type === 'status_creation'
      const eventType = statusCreation ? (approved ? 'status_request_approved' : 'status_request_rejected') : approved ? approval.type === 'project_completion' ? 'project_approved' : approval.type === 'task_deletion' ? 'task_deleted' : 'task_completed' : 'task_rejected'
      const description = statusCreation ? `Status request "${approval.metadata?.statusName || 'New status'}" ${approved ? 'approved' : 'rejected'}` : `${task ? `Task "${task.title}"` : 'Project'} ${approved ? 'approval accepted' : 'approval rejected'}`
      await tx.create('projecttimelineevents', { _id: newProjectRecordId(), project: project._id, relatedTask: task?._id || null, createdBy: employeeId, type: eventType, description, metadata: { requestType: approval.type, rejectionComment: comment, statusName: approval.metadata?.statusName, subtasksUnmarked: unmarked, newStatus: nextTask?.status || nextProject.status }, createdAt: now, updatedAt: now })
    }
    return { approval: nextApproval, task: nextTask, oldTask: task, project: nextProject, oldProject: project, employeeId, unmarked, approved }
  })
}
const resolution = options => taskHandler(async (request, { requestId }) => {
  const auth = await taskAuth(request), input = options.cancel ? {} : await request.json(), result = await resolveNativeApproval(auth.database, auth.user, requestId, input, options)
  if (!options.cancel) {
    if (result.task) await calculateCompletionPercentage(id(result.project), auth.database)
    try {
      const common = { projectId: id(result.project), changedByEmployeeId: result.employeeId, triggeredByUserId: auth.user._id || auth.user.userId, eventTimestamp: result.approval.updatedAt, database: auth.database }
      if (result.task && result.task.status !== result.oldTask.status) await queueTaskStatusChangedEmailNotifications({ ...common, taskId: id(result.task), oldStatus: result.oldTask.status, newStatus: result.task.status })
      if (result.project.status !== result.oldProject.status) await queueProjectStatusChangedEmailNotifications({ ...common, oldStatus: result.oldProject.status, newStatus: result.project.status })
    } catch (error) { console.error('Approval email queue failed:', error.message) }
    if (!result.approved && result.task && ['task_review', 'task_completion'].includes(result.approval.type)) after(async () => {
      try {
        const assignments = await projectRows(auth.database, 'taskassignees', [f('task', id(result.task)), f('assignmentStatus', 'accepted')]), recipients = []
        for (const assignment of assignments) recipients.push(...(await auth.database.list('users', { filters: [f('employeeId', id(assignment.user))], limit: 2 })).records.map(row => row._id))
        await notifyTaskReviewRejected(result.project, result.task, await auth.database.get('employees', result.employeeId), recipients, input.comment, result.unmarked, auth.database)
      } catch (error) { console.error('Task rejection notification failed:', error.message) }
    })
    if (result.approval.type === 'status_creation') after(async () => {
      try {
        const requester = await auth.database.get('employees', id(result.approval.requestedBy))
        await notifyStatusRequestResolved(result.project, requester, result.approval.metadata?.statusName, result.approved, input.comment, auth.database)
      } catch (error) { console.error('Status request response notification failed:', error.message) }
    })
  }
  return NextResponse.json({ success: true, message: options.cancel ? 'Request cancelled' : result.approved ? 'Request approved' : 'Request rejected', ...(options.taskCompletionOnly ? { data: result.approval } : {}) })
})
export const resolveProjectApproval = resolution({})
export const resolveTaskCompletion = resolution({ taskCompletionOnly: true })
export const cancelProjectApproval = resolution({ cancel: true })
export const markStatusRequestsSeen = taskHandler(async request => {
  const auth = await taskAuth(request), employeeId = id(auth.user.employeeId)
  const { projectId } = await request.json()
  if (!projectId) fail('Project is required')
  const rows = await projectRows(auth.database, 'projectapprovalrequests', [f('project', id(projectId)), f('type', 'status_creation'), f('requestedBy', employeeId)])
  const unseen = rows.filter(row => ['approved', 'rejected'].includes(row.status) && !row.requesterSeenAt)
  for (const row of unseen) await auth.database.mutate('projectapprovalrequests', row._id, current => current ? { ...current, requesterSeenAt: new Date(), updatedAt: new Date() } : null)
  if (unseen.length) after(async () => {
    try {
      await emitEvent(EVENTS.SIDEBAR_COUNTS_UPDATED, { reason: 'status-requests-seen' }, { userIds: [id(auth.user._id || auth.user.userId)], databaseName: auth.database.databaseName })
    } catch (error) { console.error('Status request seen event failed:', error.message) }
  })
  return NextResponse.json({ success: true, marked: unseen.length })
})
export const handleApprovalDelete = taskHandler(async (request, { requestId }) => {
  const auth = await taskAuth(request), employeeId = id(auth.user.employeeId)
  const approval = await auth.database.get('projectapprovalrequests', requestId)
  if (!approval) fail('Request not found', 404)
  if (approval.type === 'status_creation' && ['approved', 'rejected'].includes(approval.status)) {
    const project = await auth.database.get('projects', id(approval.project))
    const isRequester = id(approval.requestedBy) === employeeId
    const isOwner = auth.user.role === 'admin' || (project && projectHeads(project).includes(employeeId))
    if (!isRequester && !isOwner) fail('Only the requester or project head can delete this request', 403)
    await auth.database.delete('projectapprovalrequests', requestId)
    return NextResponse.json({ success: true, message: 'Status request deleted' })
  }
  const result = await resolveNativeApproval(auth.database, auth.user, requestId, {}, { cancel: true })
  return NextResponse.json({ success: true, message: 'Request cancelled', data: result.approval })
})
