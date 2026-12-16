import { POST } from '@/app/api/ai/generate-text/route'
import { POST as adminPOST } from '@/app/api/superadmin/generate-text/route'
import { getAuthAndDatabase } from '@/lib/auth'
import { verifySuperAdmin } from '@/lib/superadminAuth'
import { generateContent } from '@/lib/gemini'
import { isMiraExecutionPath } from '@/lib/miraAccess.server'

jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('@/lib/superadminAuth', () => ({ verifySuperAdmin: jest.fn() }))
jest.mock('@/lib/gemini', () => ({ getAIAvailability: () => ({ anyAvailable: true }), generateContent: jest.fn() }))

const request = (context, type = 'field') => new Request('https://example.test/api/ai/generate-text', {
  method: 'POST', body: JSON.stringify({ context, type }),
})
beforeEach(() => {
  jest.clearAllMocks()
  getAuthAndDatabase.mockResolvedValue({ success: true })
  verifySuperAdmin.mockResolvedValue({ success: true })
  generateContent.mockResolvedValue('  Clean draft  ')
})

test('tenant writing requires Mira access and the administrator endpoint requires its own session', async () => {
  for (const path of ['/api/ai/generate-text', '/api/ideas/expand', '/api/mail/compose-ai']) {
    expect(isMiraExecutionPath(path)).toBe(true)
  }
  getAuthAndDatabase.mockResolvedValue({ success: false, status: 403 })
  verifySuperAdmin.mockResolvedValue({ success: false })
  const context = { label: 'Notes', original: 'Text' }
  expect((await POST(request(context))).status).toBe(403)
  expect((await adminPOST(request(context))).status).toBe(401)
  expect(generateContent).not.toHaveBeenCalled()
})

test.each([POST, adminPOST])('only selected writing material reaches the model, and responses are private', async route => {
  const response = await route(request({ label: 'Notes', instructions: 'Send tomorrow', limit: 100, unrelated: 'Other personal details' }))
  expect(await response.json()).toEqual({ success: true, type: 'field', text: 'Clean draft' })
  expect(response.headers.get('cache-control')).toContain('no-store')
  const [prompt, instruction] = generateContent.mock.calls[0]
  expect(prompt).not.toContain('Other personal details')
  expect(instruction).toContain('100 characters')
})

test('malformed and unbounded inputs fail before generation; provider diagnostics are not returned', async () => {
  expect((await POST(new Request('https://example.test/api/ai/generate-text', { method: 'POST', body: '{' }))).status).toBe(400)
  for (const context of [{}, { label: 'Text' }, { label: 'Notes', instructions: [] }, { label: 'Notes', original: 'x'.repeat(12001) }]) {
    expect((await POST(request(context))).status).toBe(400)
  }
  expect(generateContent).not.toHaveBeenCalled()
  generateContent.mockRejectedValueOnce(new Error('private provider diagnostics'))
  const response = await POST(request({ label: 'Notes', original: 'Text' }))
  expect(response.status).toBe(503)
  expect(await response.text()).not.toContain('private provider diagnostics')
})
