import { randomUUID } from 'node:crypto'
import { workflowStore } from '../helpers/firestoreWorkflowStore'
import { liveUsers } from '@/lib/adminOperations.server'
import { getAuthAndDatabase } from '@/lib/auth'
import { POST, DELETE } from '@/app/api/user/heartbeat/route'
import { GET } from '@/app/api/admin/live-users/route'

jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('@/lib/rbacSessionRefresh', () => ({ refreshAffectedUsers: jest.fn() }))

const user = { _id: 'u', isActive: true, role: 'employee', employeeId: 'e' }
const admin = { _id: 'admin', isActive: true, role: 'admin' }
const head = { _id: 'head', isActive: true, role: 'department_head', employeeId: 'h' }
const now = new Date()
const ago = seconds => new Date(+now - seconds * 1000)
const desktop = { platform: 'win32', lastSeen: ago(12), until: ago(-288), id: randomUUID(), recoveryId: randomUUID() }
let db
beforeEach(() => {
  db = workflowStore({
    users: [user, admin, head],
    employees: [{ _id: 'e', department: 'd' }, { _id: 'h', department: 'other' }],
    departments: [{ _id: 'd', isActive: true }, { _id: 'other', isActive: true, head: 'h' }],
    desktopsessions: [{ _id: 'u', employeeId: 'e', lastSeen: now, devices: [
      desktop, { ...desktop, paused: true }, { ...desktop, lastSeen: ago(125) }, { ...desktop, until: ago(1) },
    ] }],
  })
  getAuthAndDatabase.mockResolvedValue({ success: true, user, database: db })
})

async function pulse(agent, clientId, method = POST) {
  const req = new Request('https://example.org/api/user/heartbeat', {
    method: method === POST ? 'POST' : 'DELETE', headers: { 'user-agent': agent },
    body: JSON.stringify({ clientId, employeeId: 'h', userAgent: 'forged', visible: true }),
  })
  expect((await method(req)).status).toBe(200)
}

test('parallel mobile, desktop and web sessions survive another tab and disconnect independently', async () => {
  const web = randomUUID(), mobile = randomUUID()
  await pulse('TalioMobile/Android', mobile)
  await pulse('Windows Chrome/100', web)
  await pulse('Windows Chrome/100', web)
  await pulse('Electron/33', randomUUID())
  const result = await liveUsers(db, admin)
  expect(result.summary.activeNow).toBe(1)
  const devices = result.users.activeNow[0].devices
  expect(devices.map(d => d.label).sort()).toEqual(['Android app', 'Chrome · Windows', 'Windows desktop'])
  expect(result.byDepartment.find(d => d.id === 'd').users[0].devices).toEqual(devices)
  for (const d of devices) expect(Object.keys(d).sort()).toEqual(['label', 'lastSeen', 'type'])
  await pulse('Windows Chrome/100', web, DELETE)
  const { online } = await liveUsers(db, admin, new Date(), true)
  expect(online[0].devices.map(d => d.type)).toEqual(['mobile', 'desktop'])
  expect((await liveUsers(db, admin, ago(-150), true)).online).toEqual([])
})

test('snapshot enforces current department, role, employee link and active status', async () => {
  expect((await liveUsers(db, head, now, true)).online).toEqual([])
  expect((await liveUsers(db, head, now)).users.activeNow).toEqual([])
  await expect(liveUsers(db, { ...user, role: 'admin' }, now, true)).rejects.toMatchObject({ status: 403 })
  await db.mutate('employees', 'e', row => ({ ...row, department: 'other' }))
  expect((await liveUsers(db, head, now, true)).online).toHaveLength(1)
  await db.mutate('desktopsessions', 'u', row => ({ ...row, employeeId: 'h' }))
  expect((await liveUsers(db, admin, now, true)).online).toEqual([])
  await db.mutate('users', 'admin', row => ({ ...row, isActive: false }))
  await expect(liveUsers(db, admin, now, true)).rejects.toMatchObject({ status: 403 })
})

test('same-platform browsers stay distinct, and mobile logout removes only its own signal', async () => {
  const ios = randomUUID()
  await pulse('TalioMobile/iOS', ios)
  await pulse('Macintosh Safari/17', randomUUID())
  await pulse('Macintosh Safari/17', randomUUID())
  await pulse('TalioMobile/iOS', ios, DELETE)
  const { online } = await liveUsers(db, admin, new Date(), true)
  expect(online[0].devices.map(d => d.type)).toEqual(['web', 'web', 'desktop'])
  expect((await db.list('userpresences')).records[0].lastMobileHeartbeat).toBeNull()
})

test('device snapshot is private, includes off-shift desktops and omits full directory data', async () => {
  await db.create('desktopavailability', { _id: 'head', employeeId: 'h', lastSeen: now,
    devices: [{ ...desktop, platform: 'darwin' }, { ...desktop, platform: 'linux' }] })
  getAuthAndDatabase.mockResolvedValue({ success: true, user: admin, database: db })
  const response = await GET(new Request('https://example.org/api/admin/live-users?devices=1'))
  expect(response.headers.get('cache-control')).toContain('no-store')
  const { data } = await response.json()
  expect(data.online.find(u => u.userId === 'head').devices.map(d => d.label)).toEqual(['macOS desktop', 'Linux desktop'])
  expect(data.users).toBeUndefined()
  expect(db.list.mock.calls.some(([collection]) => collection === 'attendances')).toBe(false)
})
