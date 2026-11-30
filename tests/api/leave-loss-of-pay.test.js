jest.mock('@/lib/platform/firestoreQueries.server', () => ({
  collectFirestorePages: jest.fn(async (store, name, { filters = [] } = {}) => store.__all(name, filters)),
  readFirestoreReferences: jest.fn(async () => new Map()),
}))

import { submitLeaveRequest } from '@/lib/leaveRequests.server'
import { paidLeaveCovering } from '@/lib/leavePolicy'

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

const actor = { _id: userId, employeeId, role: 'employee' }
const newJoiner = { _id: employeeId, firstName: 'New', status: 'probation', dateOfJoining: '2026-09-07' }
const lop = (startDate, endDate = startDate, extra = {}) => ({ leaveType: 'LWP', startDate, endDate, reason: 'Personal work', ...extra })
const halfDay = (leaveType, date) => ({ leaveType, startDate: date, endDate: date, reason: 'Personal work', requestType: 'half_day', halfDayPeriod: 'first_half' })
const halfDayLimit = limit => [{ _id: 'settings', leave: { halfDayPolicy: { defaultAnnualLimit: limit } } }]

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] })
  jest.setSystemTime(new Date('2026-11-26T06:00:00Z'))
})
afterEach(() => jest.useRealTimers())

describe('paidLeaveCovering', () => {
  const cl = { leaveType: { code: 'CL' }, requiresBalance: true, available: 1, isLocked: false }
  test('finds unlocked paid leave that covers the days', () => {
    expect(paidLeaveCovering([cl], 1)).toBe(cl)
    expect(paidLeaveCovering([cl], 0)).toBe(cl) // no dates yet: half a day is enough
  })
  test('ignores locked, short, unpaid and HR-granted balances', () => {
    expect(paidLeaveCovering([{ ...cl, isLocked: true }], 1)).toBeNull()
    expect(paidLeaveCovering([cl], 2)).toBeNull()
    expect(paidLeaveCovering([{ ...cl, requiresBalance: false, isLeaveWithoutPay: true, available: null }], 1)).toBeNull()
    expect(paidLeaveCovering([{ ...cl, manualAllocation: true, available: 5 }], 1)).toBeNull()
  })
})

describe('Loss of Pay (LOP)', () => {
  test('is refused while unlocked paid leave can cover the days', async () => {
    const store = createStore()
    await expect(submitLeaveRequest(store, actor, lop('2026-12-02')))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('Please use it before Loss of Pay') })
    expect(store.data.leaves).toHaveLength(0)
  })

  test('a new joiner with locked leave can take a full-day LOP, and the LOP type is created once', async () => {
    const store = createStore({ employees: [newJoiner] })
    const result = await submitLeaveRequest(store, actor, lop('2026-12-04'))
    expect(result).toMatchObject({ isLeaveWithoutPay: true, unpaidReason: 'employee_choice', leaveTypeCode: 'LWP', numberOfDays: 1 })
    const lwpTypes = store.data.leavetypes.filter(type => type.code === 'LWP')
    expect(lwpTypes).toHaveLength(1)
    expect(lwpTypes[0]._id).toMatch(/^[a-f\d]{24}$/)
    await submitLeaveRequest(store, actor, lop('2026-12-05'))
    expect(store.data.leavetypes.filter(type => type.code === 'LWP')).toHaveLength(1)
  })

  test('a new joiner can take a half-day LOP even with no half-day allowance', async () => {
    const store = createStore({ employees: [newJoiner], companysettings: halfDayLimit(0) })
    const result = await submitLeaveRequest(store, actor, halfDay('LWP', '2026-12-04'))
    expect(result).toMatchObject({ isLeaveWithoutPay: true, isHalfDay: true, numberOfDays: 0.5 })
  })

  test('LOP half days do not use up the paid half-day limit', async () => {
    const store = createStore({ companysettings: halfDayLimit(1), leaves: [{
      _id: 'old-lop', employee: employeeId, leaveType: 'LWP', isLeaveWithoutPay: true, isHalfDay: true, status: 'approved',
      startDate: new Date('2026-10-05'), endDate: new Date('2026-10-05'), numberOfDays: 0.5,
    }] })
    const result = await submitLeaveRequest(store, actor, halfDay('CL', '2026-12-02'))
    expect(result).toMatchObject({ isHalfDay: true, isLeaveWithoutPay: false, numberOfDays: 0.5 })
    await expect(submitLeaveRequest(store, actor, halfDay('CL', '2026-12-03'))).rejects.toThrow('No half-day balance remains')
  })
})
