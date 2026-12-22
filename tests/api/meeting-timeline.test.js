import { workflowStore } from '../helpers/firestoreWorkflowStore'
import { listMeetings } from '@/lib/meetings/store.server'
import { EMPTY_ROOM_GRACE_MS, meetingTimeline } from '@/lib/meetings/meetingTimeline'

jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))

const now = Date.parse('2026-12-22T10:00:00Z')
const startAt = minutes => new Date(now + minutes * 60000)
const meeting = (id, minutes, extra = {}) => ({
  _id: id, title: id, type: 'online', status: 'scheduled', organizer: 'me',
  scheduledStart: startAt(minutes), scheduledEnd: startAt(minutes + 30), ...extra,
})
const list = (database, params) => listMeetings(database, { _id: 'me' }, new URLSearchParams(params))
const ids = result => result.records.map(row => row._id)

beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(now))
afterEach(() => jest.restoreAllMocks())

test('upcoming is nearest first across pages and scoped search and filters run before slicing', async () => {
  const database = workflowStore({
    employees: [{ _id: 'host', firstName: 'Test', lastName: 'Host' }],
    meetings: [
      ...Array.from({ length: 22 }, (_, index) => meeting(String(index), 30 - index)),
      meeting('other', 1, { organizer: 'other' }),
      meeting('soon', 2, { status: 'rescheduled' }),
      meeting('later', 60, { type: 'offline', organizer: 'host', inviteeEmployeeIds: ['me'] }),
      meeting('completed early', 3, { status: 'completed' }),
      meeting('cancelled', 4, { status: 'cancelled' }),
      meeting('closed', 5, { isLinkActive: false }),
    ],
  })
  const first = await list(database, 'period=upcoming')
  expect(first.pagination).toMatchObject({ pages: 2, total: 24, nextChangeAt: +startAt(2) })
  expect(ids(first).slice(0, 3)).toEqual(['soon', '21', '20'])
  expect(ids(await list(database, 'period=upcoming&page=2'))).toEqual(['2', '1', '0', 'later'])
  expect(ids(await list(database, 'period=upcoming&view=invited&type=offline&search=TEST+host'))).toEqual(['later'])
  expect(ids(await list(database, 'period=upcoming&search=later'))).toEqual(['later'])
  expect(ids(await list(database, 'period=cancelled'))).toEqual(['cancelled'])
  expect(ids(await list(database, 'period=past'))).toEqual(['closed', 'completed early'])
  expect(ids(await list(database, 'roomId=not-found'))).toEqual([])
})

test('the exact start and end move meetings to Now and Past, including stale statuses', async () => {
  const database = workflowStore({ meetings: [
    meeting('starting', 0), meeting('ending', -30), meeting('expired', -45, { status: 'in-progress' }),
    meeting('overtime', -60, { status: 'in-progress', continuing: true }),
    meeting('early finish', 1, { actualEnd: startAt(-1) }),
    meeting('explicitly expired', 1, { status: 'expired' }),
  ] })
  expect(ids(await list(database, 'period=upcoming'))).toEqual([])
  expect(ids(await list(database, 'period=now'))).toEqual(['overtime', 'starting'])
  expect(ids(await list(database, 'period=past'))).toEqual(['early finish', 'explicitly expired', 'ending', 'expired'])
  const room = meeting('rejoin', -60, { status: 'in-progress', roomEmptySince: startAt(0) })
  expect(meetingTimeline(room, now)).toEqual({ period: 'now', changesAt: now + EMPTY_ROOM_GRACE_MS })
  expect(meetingTimeline(room, now + EMPTY_ROOM_GRACE_MS).period).toBe('past')
})
