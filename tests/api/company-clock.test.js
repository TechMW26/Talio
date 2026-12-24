import { GET as daily } from '@/app/api/productivity/daily/route'
import { GET as gallery } from '@/app/api/activity/screenshots/route'
import { GET as mosaic } from '@/app/api/productivity/composite/route'
import { verifyTokenFromRequest } from '@/lib/auth'
import { getScreenshotStore, listScreenshotMaintenanceRecords } from '@/lib/platform/firestoreScreenshots.server'
import { canViewTenantScreenshots } from '@/lib/productivityPermissions'
import { companyClock } from '@/lib/companyClock.server'
import { generateRecurringStarts } from '@/lib/meetingRecurrence'
import { formatClockInput, formatClock, getDateKeyInTimezone, getStartOfDayInTimezone, getEndOfDayInTimezone, shiftDateKey } from '@/lib/timezone'

jest.mock('next/server', () => ({ NextResponse: { json: (body, init) => new Response(JSON.stringify(body), init) } }))
jest.mock('@/lib/auth', () => ({ verifyTokenFromRequest: jest.fn() }))
jest.mock('@/lib/productivityPermissions', () => ({ canViewTenantScreenshots: jest.fn() }))
jest.mock('@/lib/platform/firestoreScreenshots.server', () => ({
  getScreenshotStore: jest.fn(), findScreenshotComposite: jest.fn(), listScreenshotMaintenanceRecords: jest.fn(),
}))

const ny = 'America/New_York'
const shot = { _id: 'shot', dateString: '2026-12-23', capturedAt: '2026-12-24T12:30:00.000Z' }
const id = 'b'.repeat(24)
const request = { url: 'https://example.invalid/?userId=' + id + '&date=2026-12-24' }

test('cross-day archives use the source image key, original rectangle and corrected day counts', async () => {
  const source = { _id: 'c'.repeat(24), user: id, dateString: '2026-12-23', width: 800, height: 300, columns: 2,
    tiles: [{ index: 0, capturedAt: '2026-12-23T18:29:59Z' }, { index: 1, capturedAt: '2026-12-23T18:30:00Z', x: 400, y: 0, width: 400, height: 300 }] }
  const db = {
    get: async name => name === 'users' ? { _id: id, company: 'team' } : { timezone: 'Asia/Kolkata' },
    list: jest.fn(async name => ({ records: name === 'screenshotcomposites' ? [source] : [] })),
  }
  getScreenshotStore.mockResolvedValue(db)
  listScreenshotMaintenanceRecords.mockResolvedValue([])
  expect(await (await mosaic(request)).json()).toMatchObject({ composite: {
    dateString: '2026-12-24', tileCount: 1, imageUrl: null,
    sources: [{ imageUrl: expect.stringContaining('date=2026-12-23') }], tiles: [{ source: 0, x: 400, index: 0 }],
  } })
  expect(await (await daily(request)).json()).toMatchObject({ stats: { total: 1, compositeTiles: 1 }, archiveSplit: true, analysis: null })
  db.list.mockClear()
  canViewTenantScreenshots.mockResolvedValue(false)
  expect((await mosaic(request)).status).toBe(403)
  expect(db.list).not.toHaveBeenCalled()
})

beforeEach(() => {
  jest.clearAllMocks()
  verifyTokenFromRequest.mockResolvedValue({ success: true, user: { _id: 'admin', role: 'admin', company: 'other' }, tenant: { databaseName: 'fixture' } })
  canViewTenantScreenshots.mockResolvedValue(true)
  listScreenshotMaintenanceRecords.mockResolvedValue([shot])
})

describe.each([['daily', daily], ['gallery', gallery]])('%s captures', (_, get) => {
  test.each([['Asia/Kolkata', '06:00 PM'], [ny, '07:30 AM']])('uses target company %s, not viewer or server', async (timezone, formattedTime) => {
    getScreenshotStore.mockResolvedValue({
      get: async (name, key) => ({
        users: { _id: id, employeeId: 'employee' }, employees: { company: 'target' },
        companies: { timezone: key === 'target' ? timezone : 'UTC' },
      })[name],
      list: jest.fn(async name => ({ records: name === 'screenshots' ? [shot] : [] })),
      count: async () => 1,
    })
    const result = await (await get(request)).json()
    const filters = get === daily ? listScreenshotMaintenanceRecords.mock.calls[0][2]
      : (await getScreenshotStore.mock.results[0].value).list.mock.calls.find(([name]) => name === 'screenshots')[1].filters
    expect(filters).toEqual([
      { field: 'user', operator: '==', value: id },
      { field: 'capturedAt', operator: '>=', value: getStartOfDayInTimezone('2026-12-24', timezone) },
      { field: 'capturedAt', operator: '<=', value: getEndOfDayInTimezone('2026-12-24', timezone) },
    ])
    if (get === gallery) expect(result.screenshots[0].dateString).toBe('2026-12-24')
    expect(result).toMatchObject({
      timezone, screenshots: [{ capturedAt: shot.capturedAt, formattedTime }],
    })
  })
  test('rejects unauthorized viewers before reading company or capture data', async () => {
    const db = { get: jest.fn(async () => ({ _id: id })) }
    getScreenshotStore.mockResolvedValue(db)
    canViewTenantScreenshots.mockResolvedValue(false)
    expect((await get(request)).status).toBe(403)
    expect(db.get.mock.calls).toEqual([['users', id]])
    expect(listScreenshotMaintenanceRecords).not.toHaveBeenCalled()
  })
})

test('multiple companies never silently pick the first company', async () => {
  const db = { list: async name => ({ records: name === 'companies' ? [{ timezone: ny }, {}] : [{ timezone: 'Europe/London' }] }) }
  expect((await companyClock(db)).timezone).toBe('Europe/London')
  expect((await companyClock({ list: async () => ({ records: [] }) })).timezone).toBe('Asia/Kolkata')
  expect(formatClock(shot.capturedAt, 'Invalid/Zone')).toBe('06:00 PM')
  expect(formatClock('2026-12-24T18:00:00+05:30')).toBe('06:00 PM')
  expect(formatClock(null)).toBe('—')
  expect(formatClockInput(shot.capturedAt)).toBe('18:00')
  expect(formatClockInput('2026-12-24T18:30:00Z')).toBe('00:00')
  expect(formatClockInput(shot.capturedAt, ny)).toBe('07:30')
})

test('calendar labels and instants are distinct at midnight', () => {
  expect(getDateKeyInTimezone('2026-12-25', ny)).toBe('2026-12-25')
  expect(getDateKeyInTimezone('2026-12-25T01:00:00Z', ny)).toBe('2026-12-24')
  expect(getDateKeyInTimezone('2026-12-24T18:30:00Z')).toBe('2026-12-25')
  expect(shiftDateKey('2027-01-01', -1)).toBe('2026-12-31')
})

test.each([['2026-03-08', 23], ['2026-11-01', 25]])('%s follows DST boundaries', (key, hours) => {
  expect(+getEndOfDayInTimezone(key, ny) + 1 - getStartOfDayInTimezone(key, ny)).toBe(hours * 3600000)
})

test('daily meetings retain their wall time across DST', () => {
  const starts = generateRecurringStarts('2026-03-07T14:00:00Z', { pattern: 'daily', endDate: '2026-03-09' }, ny)
  expect(starts.map(date => date.toISOString())).toEqual([
    '2026-03-07T14:00:00.000Z', '2026-03-08T13:00:00.000Z', '2026-03-09T13:00:00.000Z',
  ])
})
