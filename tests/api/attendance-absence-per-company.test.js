jest.mock('@/lib/pushNotification', () => ({ sendPushToUser: jest.fn(async () => ({})) }))
import { processAbsenceDateForTenant } from '@/lib/services/attendanceAbsenceService.server'
import { sendPushToUser } from '@/lib/pushNotification'

const compare = (actual, operator, value) => {
  const a = actual instanceof Date || value instanceof Date ? new Date(actual).getTime() : actual
  const b = value instanceof Date ? value.getTime() : value
  if (operator === '==') return String(a?._id ?? a) === String(b?._id ?? b)
  if (operator === 'in') return b.map(String).includes(String(a))
  if (operator === '>=') return a >= b
  if (operator === '<=') return a <= b
  return false
}

function createStore(data) {
  const all = (name, filters = []) => (data[name] || []).filter(record => filters.every(({ field, operator, value }) => compare(record[field], operator, value)))
  const store = {
    data,
    async get(name, id) { return (data[name] || []).find(record => String(record._id) === String(id)) || null },
    async list(name, { filters = [] } = {}) { return { records: all(name, filters), nextCursor: null } },
    async create(name, record) { (data[name] = data[name] || []).push(record); return record },
    async transaction(run) { return run(store) },
  }
  return store
}

const SUNDAY = new Date('2026-11-29T06:00:00Z') // Sunday 29 Nov 2026 in India
const MONDAY = new Date('2026-11-30T06:00:00Z')

function tenant() {
  return createStore({
    companysettings: [{ _id: 'settings', timezone: 'Asia/Kolkata' }],
    // The first company in the list is a venture that also works on Sunday.
    companies: [
      { _id: 'venture', name: 'Retail Venture', timezone: 'Asia/Kolkata', workingHours: { workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] } },
      { _id: 'head-office', name: 'Head Office', timezone: 'Asia/Kolkata', workingHours: { workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] } },
    ],
    employees: [
      { _id: 'store-staff', userId: 'u1', status: 'active', company: 'venture' },
      { _id: 'krishna', userId: 'u2', status: 'active', company: 'head-office' },
      { _id: 'shraddha', userId: 'u3', status: 'active', company: { _id: 'head-office' } },
    ],
    users: [], leaves: [], attendances: [], holidays: [], attendanceleaveguards: [],
  })
}

describe('absences follow each company\'s own working days', () => {
  beforeEach(() => sendPushToUser.mockClear())

  test('on Sunday, head-office staff are not marked absent even if another venture works Sundays', async () => {
    const store = tenant()
    const result = await processAbsenceDateForTenant({ database: store, date: SUNDAY, sendNotifications: true })
    const absent = store.data.attendances.map(record => String(record.employee))
    expect(absent).toEqual(['store-staff'])
    expect(sendPushToUser).toHaveBeenCalledTimes(1)
    expect(result.marked).toBe(1)
    expect(result.companies.find(part => part.company === 'Head Office')).toMatchObject({ skipped: true, skipReason: 'weekend' })
  })

  test('on a working day everyone without attendance is marked, once', async () => {
    const store = tenant()
    const result = await processAbsenceDateForTenant({ database: store, date: MONDAY })
    expect(store.data.attendances.map(record => String(record.employee)).sort()).toEqual(['krishna', 'shraddha', 'store-staff'])
    expect(result.marked).toBe(3)
  })

  test('employees without a company still use the tenant default (Mon-Fri if nothing is set)', async () => {
    const store = createStore({
      companysettings: [{ _id: 'settings', timezone: 'Asia/Kolkata' }], companies: [],
      employees: [{ _id: 'solo', userId: 'u9', status: 'active' }],
      users: [], leaves: [], attendances: [], holidays: [], attendanceleaveguards: [],
    })
    expect((await processAbsenceDateForTenant({ database: store, date: SUNDAY })).marked).toBe(0)
    expect((await processAbsenceDateForTenant({ database: store, date: MONDAY })).marked).toBe(1)
  })
})
