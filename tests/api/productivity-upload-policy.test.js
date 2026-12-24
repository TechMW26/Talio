import { POST } from '@/app/api/activity/screenshot/route'
import { verifyTokenFromRequest } from '@/lib/auth'
import { getFirestoreTenantDatabase } from '@/lib/platform/firestoreApplication.server'
import { uploadScreenshot } from '@/lib/mediaStorage'
import { processImage } from '@/lib/imagePipeline'
import { isWithinOfficeHours } from '@/lib/officeHours'
jest.mock('next/server', () => ({ NextResponse: { json: (body, init) => new Response(JSON.stringify(body), init) } }))
jest.mock('@/lib/auth', () => ({ verifyTokenFromRequest: jest.fn() }))
jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))
jest.mock('@/lib/mediaStorage', () => ({ uploadScreenshot: jest.fn(), getScreenshot: jest.fn(), deleteScreenshot: jest.fn() }))
jest.mock('@/lib/officeHours', () => ({ isWithinOfficeHours: jest.fn() }))
jest.mock('@/lib/imagePipeline', () => ({ processImage: jest.fn(), ImagePipelineError: class extends Error {} }))
jest.mock('@/lib/productivityPermissions', () => ({ canViewTenantScreenshots: jest.fn() }))
beforeEach(() => {
  jest.clearAllMocks()
  verifyTokenFromRequest.mockResolvedValue({ success: true, user: { _id: 'u', role: 'employee' }, tenant: { databaseName: 'tenant-a' } })
  getFirestoreTenantDatabase.mockResolvedValue({ get: async () => ({ screenshotsEnabled: false }) })
})
test('disabled tenant drops upload before parsing bytes or storing media', async () => {
  const request = { formData: jest.fn() }
  const response = await POST(request)
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ success: true, dropped: true, captureEnabled: false })
  expect(request.formData).not.toHaveBeenCalled()
  expect(uploadScreenshot).not.toHaveBeenCalled()
  expect(getFirestoreTenantDatabase).toHaveBeenCalledWith('tenant-a', expect.any(Object))
})
test('protected roles remain prohibited irrespective of tenant switch', async () => {
  verifyTokenFromRequest.mockResolvedValue({ success: true, user: { _id: 'u', role: 'hr' }, tenant: { databaseName: 'tenant-a' } })
  expect((await POST({})).status).toBe(403)
})
test('unapproved asset uploads are dropped before processing the image', async () => {
  getFirestoreTenantDatabase.mockResolvedValue({ get: async () => ({ screenshotsEnabled: true }) })
  const file = { arrayBuffer: jest.fn() }
  const formData = jest.fn(async () => new Map([['captureType', 'asset'], ['screenshot', file]]))
  const headers = new Headers({ 'x-talio-asset-code': 'LT-1' })
  expect((await (await POST({ headers, formData })).json()).dropped).toBe(true)
  expect(formData).not.toHaveBeenCalled()
  expect((await (await POST({ formData })).json()).dropped).toBe(true)
  expect(file.arrayBuffer).not.toHaveBeenCalled()
  expect(uploadScreenshot).not.toHaveBeenCalled()
})
test('normal uploads preserve the instant but index the employee company day', async () => {
  const timezone = 'America/Los_Angeles'
  const db = {
    get: async name => ({
      servicesettings: { screenshotsEnabled: true }, users: { employeeId: 'e1' },
      employees: { company: 'c1', employeeCode: 'TEST' }, companies: { timezone },
    })[name],
    list: async () => ({ records: [] }),
    create: jest.fn(),
  }
  getFirestoreTenantDatabase.mockResolvedValue(db)
  isWithinOfficeHours.mockReturnValue({ allowed: true })
  processImage.mockResolvedValue({ buffer: Buffer.from('fixture'), format: 'webp', mimeType: 'image/webp' })
  uploadScreenshot.mockResolvedValue({ _id: 'mock-media' })
  const timestamp = '2026-12-25T01:30:00.000Z'
  const formData = async () => new Map([['screenshot', { arrayBuffer: async () => Buffer.from('test') }], ['timestamp', timestamp]])
  expect((await POST({ formData })).status).toBe(200)
  expect(db.create).toHaveBeenCalledWith('screenshots', expect.objectContaining({
    capturedAt: new Date(timestamp), dateString: '2026-12-24', metadata: expect.objectContaining({ timezone }),
  }))
})
test('asset uploads recheck eligibility and use server time and the normal private screenshot store', async () => {
  const laptop = { _id: 'l1', status: 'assigned', assignedTo: 'e1', category: 'laptop' }
  const db = {
    get: async name => ({ servicesettings: { allowClockedOutScreenshots: true }, users: { role: 'employee', employeeId: 'e1', isActive: true }, employees: { employeeCode: 'EMP' } })[name],
    list: async name => ({ records: name === 'assets' ? [laptop] : [] }),
    create: jest.fn(),
  }
  getFirestoreTenantDatabase.mockResolvedValue(db)
  isWithinOfficeHours.mockReturnValue({ allowed: true })
  processImage.mockResolvedValue({ buffer: Buffer.from('fixture'), format: 'webp', mimeType: 'image/webp' })
  uploadScreenshot.mockResolvedValue({ _id: 'mock-media' })
  const formData = jest.fn(async () => new Map([['screenshot', { arrayBuffer: async () => Buffer.from('test') }], ['captureType', 'asset'], ['timestamp', '2001-01-01']]))
  const headers = new Headers({ 'x-talio-asset-code': 'LT-1' })
  const start = Date.now()
  const response = await POST({ headers, formData })
  expect(response.status).toBe(200)
  expect(db.create).toHaveBeenCalledWith('screenshots', expect.objectContaining({
    employee: 'e1', user: 'u', captureType: 'asset', metadata: expect.objectContaining({ assetId: 'l1', outsideAttendance: true }),
  }))
  expect(+db.create.mock.calls[0][1].capturedAt).toBeGreaterThanOrEqual(start)
  laptop.assignedTo = 'someone-else'
  expect((await (await POST({ headers, formData })).json()).dropped).toBe(true)
  expect(formData).toHaveBeenCalledTimes(1)
  expect(uploadScreenshot).toHaveBeenCalledTimes(1)
})
