jest.mock('@/lib/platform/firestoreQueries.server', () => ({
  collectFirestorePages: jest.fn(async (store, name, { filters = [] } = {}) => store.__all(name, filters)),
  readFirestoreReferences: jest.fn(async () => new Map()),
}))

import { submitLeaveRequest } from '@/lib/leaveRequests.server'
import { listLeaveBalanceSummary } from '@/lib/leaveBalances.server'

const employeeId = '111111111111111111111111'
const leaveTypeId = '222222222222222222222222'
const userId = '333333333333333333333333'

const matches = (record, filters) => filters.every(({ field, operator, value }) => {
  const actual = record[field]
  if (operator === '==') return String(actual?._id ?? actual) === String(value?._id ?? value)
  if (operator === 'in') return value.map(item => String(item)).includes(String(actual))
  if (operator === '>=') return new Date(actual).getTime() >= new Date(value).getTime()
  if (operator === '<=') return new Date(actual).getTime() <= new Date(value).getTime()
  if (operator === '<') return new Date(actual).getTime() < new Date(value).getTime()
  return false
})

function createStore(seed = {}) {
  const data = {
    users: [{ _id: userId, employeeId, role: 'employee', isActive: true }],
    employees: [{
      _id: employeeId, firstName: 'Employee', status: 'active', dateOfJoining: '2025-01-01',
    }],
    leavetypes: [{ _id: leaveTypeId, code: 'CL', name: 'Casual Leave', isActive: true, maxDaysPerYear: 7 }],
    leavebalances: [],
    leaves: [],
    companysettings: [],
    leaveguards: [],
    ...seed,
  }
  const store = {
    data,
    __all: (name, filters = []) => (data[name] || []).filter(record => matches(record, filters)),
    async get(name, id) { return (data[name] || []).find(record => String(record._id) === String(id)) || null },
    async list(name, { filters = [], limit = 100 } = {}) { return { records: store.__all(name, filters).slice(0, limit), nextCursor: null } },
    async create(name, record) { (data[name] = data[name] || []).push(record); return record },
    async replace(name, record) {
      const collection = (data[name] = data[name] || [])
      const index = collection.findIndex(item => String(item._id) === String(record._id))
      if (index >= 0) collection[index] = record
      else collection.push(record)
      return record
    },
    async transaction(run) { return run(store) },
  }
  return store
}

const OTHER = '444444444444444444444444'
const hrNotLinked = { _id: userId, role: 'hr' } // login has no employeeId; the employee record points to it
const linkedEmployee = { _id: employeeId, firstName: 'Linked', status: 'active', dateOfJoining: '2025-01-01', userId }
const leave = extra => ({ leaveType: 'CL', startDate: '2026-12-02', endDate: '2026-12-02', reason: 'Personal work', ...extra })

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] })
  jest.setSystemTime(new Date('2026-11-26T06:00:00Z'))
})
afterEach(() => jest.useRealTimers())

describe('leave pages find the signed-in person\'s own employee profile', () => {
  test('HR login linked only from the employee side can see its balance', async () => {
    const store = createStore({ users: [{ ...hrNotLinked, isActive: true }], employees: [linkedEmployee] })
    const entries = await listLeaveBalanceSummary(store, hrNotLinked, { year: 2026 })
    expect(entries.find(entry => entry.leaveType?.code === 'CL')).toBeTruthy()
  })

  test('HR login linked only from the employee side can apply', async () => {
    const store = createStore({ users: [{ ...hrNotLinked, isActive: true }], employees: [linkedEmployee] })
    const result = await submitLeaveRequest(store, hrNotLinked, leave())
    expect(String(result.employee?._id || result.employee)).toBe(employeeId)
  })

  test('an old employee ID kept by the app does not block an employee', async () => {
    const store = createStore()
    const actor = { _id: userId, employeeId, role: 'employee' }
    const entries = await listLeaveBalanceSummary(store, actor, { employeeId: OTHER, year: 2026 })
    expect(entries.every(entry => String(entry.employee?._id || entry.employee || employeeId) === employeeId)).toBe(true)
    const result = await submitLeaveRequest(store, actor, leave({ employee: OTHER }))
    expect(String(result.employee?._id || result.employee)).toBe(employeeId)
  })

  test('a login with no employee profile gets a clear message', async () => {
    const store = createStore({ users: [{ ...hrNotLinked, isActive: true }], employees: [] })
    await expect(listLeaveBalanceSummary(store, hrNotLinked, { year: 2026 })).rejects.toMatchObject({ status: 404, message: expect.stringContaining('not linked to an employee profile') })
    await expect(submitLeaveRequest(store, hrNotLinked, leave())).rejects.toThrow('not linked to an employee profile')
  })
})

test('leave pages show the real reason instead of a generic error', () => {
  const read = file => require('fs').readFileSync(file, 'utf8')
  expect(read('app/dashboard/leave/balance/page.js')).toContain("message={error?.message || 'Failed to load leave balance'}")
  expect(read('app/dashboard/leave/apply/page.js')).toContain("message={error?.message || 'Failed to load leave balance'}")
  expect(read('app/api/leave/balance/route.js')).toContain('Please share this code with the tech team')
})
