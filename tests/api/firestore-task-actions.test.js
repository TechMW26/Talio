jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))
jest.mock('@/lib/projectCollaboration.server', () => ({ projectContext: jest.fn(), projectHandler: fn => fn }))
jest.mock('@/lib/projectNotifications', () => ({}))
jest.mock('@/lib/projectEmailNotifications', () => ({}))
jest.mock('@/lib/actionableNotifications', () => ({}))
jest.mock('@/lib/actionableNotificationStore.server', () => ({}))
jest.mock('@/lib/realtimeEvents', () => ({}))
jest.mock('@/lib/eventBus', () => ({}))
jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
import { memoryMongoDriver } from '../helpers/mongoDriver'
import { createMongoDatabase } from '@/lib/platform/mongoStore.server'
import { PROJECT_STORE_OPTIONS } from '@/lib/projects.server'
import { respondNativeAssignment, assignNativeTask, respondNativeDeletion } from '@/lib/taskActions.server'
import { mutateNativeSubtask } from '@/lib/taskSubtasks.server'
import { updateNativeTask } from '@/lib/taskDetails.server'
import { resolveNativeApproval, listProjectApprovals, getApprovalTask } from '@/lib/projectApprovals.server'
import { getAuthAndDatabase } from '@/lib/auth'
jest.setTimeout(60000)
describe('atomic task actions and review', () => {
  let database, actor, other
  const employee = 'aaaaaaaaaaaaaaaaaaaaaaaa', second = 'bbbbbbbbbbbbbbbbbbbbbbbb', project = 'cccccccccccccccccccccccc', taskId = 'dddddddddddddddddddddddd'
  beforeEach(async () => {
    database = createMongoDatabase({ ...memoryMongoDriver(), dataset: 'test-task-actions', databaseName: 'talio_company_tasks', ...PROJECT_STORE_OPTIONS })
    actor = { _id: 'actor', role: 'employee', employeeId: employee, isActive: true }; other = { _id: 'other', role: 'employee', employeeId: second, isActive: true }
    for (const user of [actor, other]) { await database.create('users', user); await database.create('employees', { _id: user.employeeId, firstName: user._id, isActive: true }); await database.create('projectmembers', { _id: user._id, project, user: user.employeeId, invitationStatus: 'accepted' }) }
    await database.create('projects', { _id: project, name: 'Project', projectHead: 'head', createdBy: employee })
    await database.create('tasks', { _id: taskId, project, title: 'Task', status: 'todo', createdBy: employee, subtasks: [{ _id: 'subtask', title: 'Subtask', completed: false }] })
    await database.create('taskassignees', { _id: 'assignment', task: taskId, user: employee, assignmentStatus: 'pending' })
  })
  test('concurrent assignment responses are single use', async () => {
    const results = await Promise.allSettled(['accept', 'reject'].map(action => respondNativeAssignment(database, actor, taskId, project, { action })))
    expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1)
    expect(await database.count('projecttimelineevents')).toBe(1)
  })
  test('board skip and completion persist once with a timeline reason and one review', async () => {
    await respondNativeAssignment(database, actor, taskId, project, { action: 'accept' })
    const original = await database.get('tasks', taskId)
    const move = { fromStatus: original.status, updatedAt: original.updatedAt, completedIds: [], skipReason: '  Started research  ' }
    const results = await Promise.allSettled([1, 2].map(() => updateNativeTask(database, actor, taskId, project, { status: 'in-progress', milestoneMove: move })))
    expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1)
    const saved = await database.get('tasks', taskId)
    expect(saved).toMatchObject({ status: 'in-progress', progressPercentage: 0, lastMilestoneMove: { reason: 'Started research', by: employee } })
    expect(saved.subtasks).toEqual(original.subtasks)
    const events = await database.list('projecttimelineevents', { limit: 20 })
    expect(events.records.filter(row => row.metadata?.reason === 'Started research')).toHaveLength(1)
    await updateNativeTask(database, actor, taskId, project, { status: 'completed', milestoneMove: { fromStatus: saved.status, updatedAt: new Date(saved.updatedAt).toISOString(), completedIds: ['subtask'] } })
    expect(await database.get('tasks', taskId)).toMatchObject({ status: 'review', progressPercentage: 100 })
    expect(await database.count('projectapprovalrequests')).toBe(1)
  })
  test.each([
    ['in-progress', { completedIds: [], skipReason: '   ' }],
    ['in-progress', { completedIds: ['subtask'], skipReason: 'Skipped' }],
    ['in-progress', { completedIds: ['unknown'] }],
    ['in-progress', { completedIds: ['subtask', 'subtask'] }],
    ['in-progress', { completedIds: ['subtask'], updatedAt: '2000-01-01' }],
    ['in-progress', { completedIds: ['subtask'], fromStatus: 'review' }],
    ['completed', { completedIds: [], skipReason: 'Not yet' }],
    ['review', { completedIds: [] }],
    ['unknown', { completedIds: ['subtask'] }]
  ])('invalid %s moves leave progress, status and timeline intact: %j', async (status, move) => {
    await respondNativeAssignment(database, actor, taskId, project, { action: 'accept' })
    const original = await database.get('tasks', taskId)
    const before = await database.count('projecttimelineevents')
    await expect(updateNativeTask(database, actor, taskId, project, { status, milestoneMove: { fromStatus: original.status, ...move } })).rejects.toThrow()
    expect(await database.get('tasks', taskId)).toEqual(original)
    expect(await database.count('projecttimelineevents')).toBe(before)
  })
  test('pending assignments and ordinary status changes cannot bypass the checklist', async () => {
    const move = { fromStatus: 'todo', completedIds: ['subtask'] }
    await expect(updateNativeTask(database, actor, taskId, project, { status: 'in-progress', milestoneMove: move })).rejects.toThrow('Accept the task')
    await respondNativeAssignment(database, actor, taskId, project, { action: 'accept' })
    await expect(updateNativeTask(database, actor, taskId, project, { status: 'completed' })).rejects.toThrow('Finish all milestones')
    await expect(updateNativeTask(database, other, taskId, project, { status: 'in-progress', milestoneMove: move })).rejects.toMatchObject({ status: 403 })
  })
  test('standalone tasks preserve estimates and comments when marking several milestones', async () => {
    const rows = ['a', 'b', 'c'].map(_id => ({ _id, title: _id, completed: false, estimatedHours: 3, comments: [{ text: 'Keep' }] }))
    await database.create('tasks', { _id: 'single', title: 'Standalone', status: 'todo', createdBy: employee, subtasks: rows })
    await updateNativeTask(database, actor, 'single', null, { status: 'in-progress', milestoneMove: { fromStatus: 'todo', completedIds: ['a', 'c'] } })
    const saved = await database.get('tasks', 'single')
    expect(saved.progressPercentage).toBe(67)
    expect(saved.subtasks.map(row => row.completed)).toEqual([true, false, true])
    expect(saved.subtasks[0]).toMatchObject({ completedBy: employee, estimatedHours: 3, comments: [{ text: 'Keep' }] })
    await updateNativeTask(database, actor, 'single', null, { status: 'completed', milestoneMove: { fromStatus: 'in-progress', completedIds: ['b'] } })
    expect(await database.get('tasks', 'single')).toMatchObject({ status: 'completed', progressPercentage: 100 })
    expect(await database.count('projectapprovalrequests')).toBe(0)
  })
  test('the board and manual confirmation share the same multi-assignee workflow', async () => {
    await respondNativeAssignment(database, actor, taskId, project, { action: 'accept' })
    await database.create('taskassignees', { _id: 'second-assignment', task: taskId, user: second, assignmentStatus: 'accepted' })
    const task = await database.get('tasks', taskId)
    await updateNativeTask(database, actor, taskId, project, { status: 'completed', milestoneMove: { fromStatus: task.status, completedIds: ['subtask'] } })
    expect(await database.get('tasks', taskId)).toMatchObject({ status: 'in-progress', progressPercentage: 0, subtasks: [{ completed: false, pendingAcceptance: true, acceptedBy: [employee] }] })
    expect(await database.count('projectapprovalrequests')).toBe(0)
    await mutateNativeSubtask(database, other, taskId, project, 'update', { subtaskId: 'subtask', action: 'acceptCompletion' })
    expect(await database.get('tasks', taskId)).toMatchObject({ status: 'review', progressPercentage: 100 })
    expect(await database.count('projectapprovalrequests')).toBe(1)
  })
  test('assignee validation rolls back all additions', async () => {
    await expect(assignNativeTask(database, actor, taskId, project, [second, 'eeeeeeeeeeeeeeeeeeeeeeee'])).rejects.toMatchObject({ status: 404 })
    expect(await database.count('taskassignees')).toBe(1)
  })
  test('multi-assignee completion waits for quorum and creates one review request', async () => {
    await respondNativeAssignment(database, actor, taskId, project, { action: 'accept' })
    await database.create('taskassignees', { _id: 'second-assignment', task: taskId, user: second, assignmentStatus: 'accepted' })
    const pending = await mutateNativeSubtask(database, actor, taskId, project, 'update', { subtaskId: 'subtask', completed: true })
    expect(pending.subtask.pendingAcceptance).toBe(true); expect(pending.task.progressPercentage).toBe(0)
    const results = await Promise.allSettled([1, 2].map(() => mutateNativeSubtask(database, other, taskId, project, 'update', { subtaskId: 'subtask', action: 'acceptCompletion' })))
    expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1)
    expect((await database.get('tasks', taskId)).status).toBe('review')
    expect(await database.count('projectapprovalrequests')).toBe(1)
  })
  test('inbox combines project completion snapshots with authorized task evidence and decision history', async () => {
    getAuthAndDatabase.mockResolvedValue({ success: true, user: actor, database })
    await database.mutate('projects', project, value => ({ ...value, projectHead: employee }))
    await database.mutate('tasks', taskId, value => ({
      ...value, description: 'Check both layouts', attachments: [{ name: 'Mobile.png', url: '/api/files/mobile' }],
      subtasks: [{ ...value.subtasks[0], comments: [{ text: 'Ready', author: second }] }],
    }))
    const base = { project, requestedBy: second, status: 'pending', createdAt: new Date('2026-12-15') }
    const note = { project, relatedTask: taskId, createdBy: second, visibility: 'team' }
    await database.create('projectnotes', { ...note, _id: 'shared', content: 'Design reference' })
    await database.create('projectnotes', { ...note, _id: 'private', visibility: 'personal', content: 'Private note' })
    await database.create('projectnotes', { ...note, _id: 'different', relatedTask: 'another', content: 'Not relevant' })
    const comment = { project, relatedTask: taskId, type: 'comment_added', createdBy: second, commentContent: 'See the mobile preview', createdAt: new Date() }
    await database.create('projecttimelineevents', { ...comment, _id: 'older', createdAt: new Date('2025-01-01') })
    await database.create('projecttimelineevents', { ...comment, _id: 'public' })
    await database.create('projecttimelineevents', { ...comment, _id: 'internal', isInternal: true })
    await database.create('projecttimelineevents', { ...comment, _id: 'irrelevant', relatedTask: 'different' })
    await database.create('projectapprovalrequests', { ...base, _id: 'review', relatedTask: taskId, type: 'task_review' })
    await database.create('projectapprovalrequests', { ...base, _id: 'old', relatedTask: taskId, type: 'task_review', status: 'rejected', reviewerComment: 'Check mobile', createdAt: new Date('2026-12-14') })
    await database.create('projectapprovalrequests', { ...base, _id: 'other-review', project: 'another', type: 'task_review', relatedTask: taskId, status: 'rejected', reviewerComment: 'Unrelated' })
    await database.create('projectcompletionapprovals', { ...base, _id: 'finish', requestRemark: 'Ready for handover', completionSnapshot: { totalTasks: 7, completedTasks: 6, pendingTasks: 1 } })
    const req = new Request('http://localhost/api/projects/approvals?status=pending')
    const list = await (await listProjectApprovals(req)).json()
    expect(list).toMatchObject({ success: true, stats: { pending: 2, approved: 0, rejected: 1 }, typeStats: { task_review: 1, project_completion: 1 } })
    expect(list.data.find(row => row._id === 'finish')).toMatchObject({ source: 'completion', reason: 'Ready for handover', completionSnapshot: { totalTasks: 7 } })
    const task = list.data.find(row => row._id === 'review').relatedTask
    expect(task).toMatchObject({ title: 'Task', attachmentCount: 1 })
    expect(task.attachments).toBeUndefined()
    const detail = await getApprovalTask(req, { params: { requestId: 'review' } })
    expect(detail.headers.get('cache-control')).toContain('no-store')
    expect(await detail.json()).toMatchObject({
      requestId: 'review', requestStatus: 'pending', history: [{ comment: 'Check mobile' }],
      data: { description: 'Check both layouts', notes: [{ content: 'Design reference' }], attachments: [{ name: 'Mobile.png' }], assignees: [{ user: { firstName: 'actor' } }],
        comments: [{ _id: 'public', author: { firstName: 'other' }, text: comment.commentContent }, { _id: 'older' }],
        subtasks: [{ comments: [{ text: 'Ready', author: { firstName: 'other' } }] }] },
    })
    await database.mutate('projectmembers', actor._id, member => ({ ...member, invitationStatus: 'rejected' }))
    const limited = await getApprovalTask(req, { params: { requestId: 'review' } })
    expect((await limited.json()).data).toMatchObject({ notes: [], comments: [] })
  })
  test('wrong-project and unauthorized requests cannot disclose task details', async () => {
    const req = new Request('http://localhost/api/projects/approvals')
    const params = { params: { requestId: 'review' } }
    await database.create('projectapprovalrequests', { _id: 'review', project, relatedTask: taskId, status: 'pending', type: 'task_review' })
    getAuthAndDatabase.mockResolvedValue({ success: true, user: actor, database })
    expect((await getApprovalTask(req, params)).status).toBe(403)
    await database.mutate('projects', project, value => ({ ...value, projectHead: employee }))
    await database.mutate('tasks', taskId, value => ({ ...value, project: 'different' }))
    expect((await getApprovalTask(req, params)).status).toBe(404)
    expect((await (await listProjectApprovals(req)).json()).data[0].relatedTask).toBeNull()
    getAuthAndDatabase.mockResolvedValue({ success: false, message: 'Sign in' })
    expect((await getApprovalTask(req, params)).status).toBe(401)
  })
  test('a task edited after opening review cannot be approved from stale evidence', async () => {
    await database.mutate('projects', project, value => ({ ...value, projectHead: employee }))
    await database.create('projectapprovalrequests', { _id: 'review', project, relatedTask: taskId, status: 'pending', type: 'task_review' })
    await database.mutate('tasks', taskId, value => ({ ...value, updatedAt: new Date('2026-12-15') }))
    await expect(resolveNativeApproval(database, actor, 'review', { action: 'approve', expectedTaskUpdatedAt: '2026-12-14' })).rejects.toMatchObject({ status: 409 })
    expect((await database.get('projectapprovalrequests', 'review')).status).toBe('pending')
  })
  test('approval cannot change wrong-project task and preserves pending request', async () => {
    await database.mutate('users', actor._id, row => ({ ...row, role: 'admin' }))
    await database.create('projectapprovalrequests', { _id: 'review', project, relatedTask: taskId, status: 'pending', type: 'task_review' })
    await database.mutate('tasks', taskId, row => ({ ...row, project: 'different' }))
    await expect(resolveNativeApproval(database, actor, 'review', { action: 'approve' })).rejects.toMatchObject({ status: 404 })
    expect((await database.get('projectapprovalrequests', 'review')).status).toBe('pending')
  })
  test('concurrent approval is single use and deletion retains all source records', async () => {
    await database.mutate('users', actor._id, row => ({ ...row, role: 'admin' }))
    await database.create('projectapprovalrequests', { _id: 'review', project, relatedTask: taskId, status: 'pending', type: 'task_deletion' })
    const results = await Promise.allSettled([1, 2].map(() => resolveNativeApproval(database, actor, 'review', { action: 'approve' })))
    expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1)
    expect((await database.get('tasks', taskId)).deletedAt).toBeTruthy()
    expect(await database.count('taskassignees')).toBe(1)
  })
  test('deactivated account cannot act using a previous auth snapshot', async () => {
    await database.mutate('users', actor._id, row => ({ ...row, isActive: false }))
    await expect(respondNativeAssignment(database, actor, taskId, project, { action: 'accept' })).rejects.toMatchObject({ status: 403 })
    expect((await database.get('taskassignees', 'assignment')).assignmentStatus).toBe('pending')
  })
})
