jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))
jest.mock('@/lib/projectCollaboration.server', () => ({ projectContext: jest.fn(), projectHandler: fn => fn }))
jest.mock('@/lib/projectNotifications', () => ({}))
jest.mock('@/lib/projectEmailNotifications', () => ({}))
jest.mock('@/lib/actionableNotifications', () => ({}))
jest.mock('@/lib/actionableNotificationStore.server', () => ({}))
jest.mock('@/lib/realtimeEvents', () => ({}))
jest.mock('@/lib/eventBus', () => ({}))
jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
import { taskInput } from '@/lib/tasks.server'

describe('task start and due dates', () => {
  const base = { title: 'Task' }

  test('same start and due date is allowed', () => {
    expect(() => taskInput({ ...base, startDate: '2026-12-06', dueDate: '2026-12-06' }, 'e')).not.toThrow()
  })

  test('start stamped later on the due day (accepted at 11 AM) is still allowed', () => {
    expect(() => taskInput({ ...base, startDate: '2026-12-06T05:30:00.000Z', dueDate: '2026-12-06' }, 'e')).not.toThrow()
  })

  test('due date on an earlier day than start is rejected', () => {
    expect(() => taskInput({ ...base, startDate: '2026-12-06', dueDate: '2026-12-05' }, 'e')).toThrow('Due date must not precede start date')
  })

  test('date pair is not re-checked when the request does not change a date', () => {
    expect(() => taskInput({ ...base, startDate: '2026-12-08', dueDate: '2026-12-05' }, 'e', { checkDates: false })).not.toThrow()
  })

  test('invalid dates are still rejected', () => {
    expect(() => taskInput({ ...base, dueDate: 'not-a-date' }, 'e', { checkDates: false })).toThrow('Invalid task date')
  })
})
