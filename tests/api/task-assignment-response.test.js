import { respondNativeAssignment } from '@/lib/taskActions.server'
import { transactionTaskContext } from '@/lib/taskDetails.server'

jest.mock('@/lib/tasks.server', () => ({ taskHandler: fn => fn }))
jest.mock('@/lib/taskDetails.server', () => ({ transactionTaskContext: jest.fn() }))
jest.mock('@/lib/projectDetails.server', () => ({}))
jest.mock('@/lib/projectService', () => ({}))
jest.mock('@/lib/actionableNotificationStore.server', () => ({}))
jest.mock('@/lib/actionableNotifications', () => ({}))
jest.mock('@/lib/projectNotifications', () => ({}))
jest.mock('@/lib/eventBus', () => ({}))
jest.mock('@/lib/projects.server', () => ({
  projectId: value => String(value?._id || value || ''),
  projectFailure: (message, status = 400) => { throw Object.assign(new Error(message), { status }) },
  newProjectRecordId: () => 'event',
}))

const estimates = [
  { id: 'b', estimatedDays: 0, estimatedHours: 2, completed: true },
  { id: 'a', estimatedDays: 1, estimatedHours: 1 },
]
function setup(user = 'me', assignmentStatus = 'pending') {
  const tx = { replace: jest.fn(), create: jest.fn() }
  const database = { transaction: jest.fn(fn => fn(tx)) }
  transactionTaskContext.mockResolvedValue({
    authority: { employeeId: 'me' }, assignments: [{ user, assignmentStatus }],
    project: { _id: 'project' },
    task: { _id: 'task', project: 'project', title: 'Design', subtasks: [
      { _id: 'a', title: 'Draft' }, { _id: 'b', title: 'Review', completed: false },
    ] },
  })
  return { tx, database, respond: input => respondNativeAssignment(database, {}, 'task', 'project', input) }
}

test('acceptance saves only estimate fields by milestone ID and calculates the total in the same transaction', async () => {
  const { tx, database, respond } = setup()
  await respond({ action: 'accept', milestoneEstimates: estimates, estimatedHours: 999 })
  expect(database.transaction).toHaveBeenCalledTimes(1)
  expect(tx.replace).toHaveBeenCalledWith('taskassignees', expect.objectContaining({ user: 'me', assignmentStatus: 'accepted' }))
  expect(tx.replace).toHaveBeenCalledWith('tasks', expect.objectContaining({
    estimatedHours: 11, subtasks: [
      { _id: 'a', title: 'Draft', estimatedDays: 1, estimatedHours: 1 },
      { _id: 'b', title: 'Review', completed: false, estimatedDays: 0, estimatedHours: 2 },
    ],
  }))
  expect(tx.create).toHaveBeenCalledWith('projecttimelineevents', expect.objectContaining({ type: 'task_assignment_accepted' }))
})

test.each([
  ['me', 'pending', [estimates[0]], 409],
  ['me', 'pending', [estimates[1], estimates[1]], 409],
  ['me', 'pending', [estimates[0], { ...estimates[1], estimatedDays: -1 }], 400],
  ['other', 'pending', estimates, 404],
  ['me', 'accepted', estimates, 409],
])('invalid or stale response does not write: %s %s %j', async (user, status, milestoneEstimates, code) => {
  const { tx, respond } = setup(user, status)
  await expect(respond({ action: 'accept', milestoneEstimates })).rejects.toMatchObject({ status: code })
  expect(tx.replace).not.toHaveBeenCalled()
  expect(tx.create).not.toHaveBeenCalled()
})

test('a rejection records the reason without modifying milestone estimates', async () => {
  const { tx, respond } = setup()
  const { task } = await respond({ action: 'reject', reason: 'On leave', milestoneEstimates: estimates })
  expect(tx.replace).toHaveBeenCalledWith('taskassignees', expect.objectContaining({ assignmentStatus: 'rejected', rejectionReason: 'On leave' }))
  expect(task.subtasks[0]).toEqual({ _id: 'a', title: 'Draft' })
})
