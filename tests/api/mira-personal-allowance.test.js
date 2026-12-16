import { createHash } from 'node:crypto'
import { workflowStore } from '../helpers/firestoreWorkflowStore'
import { getTenantCompanyByDbName } from '@/lib/tenantContext'
import { checkAndDeductMiraToken, miraMonth, readMiraTokens, redeemTalioVoiceChat } from '@/lib/miraChatStore.server'
import { getMiraPlanPolicy } from '@/lib/miraPlanQuota.server'

jest.mock('@/lib/tenantContext', () => ({ getTenantCompanyByDbName: jest.fn() }))
jest.mock('@/lib/miraVoiceAgent.server', () => ({
  verifyMiraBridgeCredential: async () => ({ jti: 'call', userId: 'me', databaseName: 'tenant-a', tokenId: 'session', authVersion: 0 }),
}))

const company = { isActive: true, subscription: { plan: 'custom' }, features: { miraAI: true }, miraTokens: { perUserAllocation: 100 } }
const grant = { _id: 'me', user: 'me', databaseName: 'tenant-a', product: 'talio', unlimited: true }
const user = { _id: 'me', isActive: true, tokenId: 'session' }
const unlimited = { unlimited: true, tokenLimit: null, tokensRemaining: null, period: 'monthly' }
const fixture = (overrides = {}) => ({
  databaseName: 'tenant-a',
  ...workflowStore({
    users: [user, { _id: 'peer', isActive: true, unlimited: true }],
    miracreditgrants: [{ ...grant, ...overrides }],
    miratokenusages: ['me', 'peer'].map(id => ({
      _id: id, user: id, month: miraMonth(), tokensUsed: 100, tokenLimit: 100,
      talioUsage: { chat: 1, voice: 82 }, unlimited: true,
    })),
  }),
})
beforeEach(() => getTenantCompanyByDbName.mockResolvedValue(company))

test('only the granted account can exceed its cap and the grant survives monthly rollover', async () => {
  const db = fixture()
  expect(await getMiraPlanPolicy(db)).toEqual({ period: 'monthly', limit: 100 })
  expect(await readMiraTokens(db, 'me')).toMatchObject({ ...unlimited, tokensUsed: 100 })
  expect(await checkAndDeductMiraToken(db, 'peer')).toMatchObject({ allowed: false, tokensRemaining: 0, tokenLimit: 100 })
  expect(await checkAndDeductMiraToken(db, 'me')).toMatchObject({ ...unlimited, allowed: true, tokensUsed: 101 })
  const key = 'call:1:' + createHash('sha256').update('hello').digest('hex')
  const attempts = await Promise.all([1, 2].map(() => checkAndDeductMiraToken(db, 'me', miraMonth(), key)))
  for (const result of attempts) expect(result).toMatchObject({ ...unlimited, allowed: true, tokensUsed: 102 })
  const handoff = () => redeemTalioVoiceChat(db, user, db, { turn: 1, bridgeCredential: 'signed' }, 'hello')
  expect(await handoff()).toMatchObject({ ...unlimited, allowed: true, tokensUsed: 102 })
  await expect(handoff()).rejects.toMatchObject({ status: 409 })
  expect(await db.get('miratokenusages', 'me')).toMatchObject({ tokenLimit: 100, tokensUsed: 102, talioUsage: { voice: 83, chat: 2 } })
  expect(await readMiraTokens(db, 'me', '2099-01')).toMatchObject({ ...unlimited, tokensUsed: 0 })
  expect(await readMiraTokens(db, 'peer', '2099-01')).toMatchObject({ tokensRemaining: 100 })
})

test.each([{ revokedAt: new Date() }, { user: 'peer' }, { databaseName: 'tenant-b' }, { product: 'mira.cloud' }, { unlimited: 'true' }])(
  'ignores invalid or revoked grants: %j', async overrides => {
    expect(await checkAndDeductMiraToken(fixture(overrides), 'me')).toMatchObject({ allowed: false, tokensRemaining: 0 })
  })

test('grants never override disabled Mira, inactive tenants or expired trials', async () => {
  const db = fixture()
  getTenantCompanyByDbName.mockResolvedValueOnce({ ...company, features: { miraAI: false } })
  expect(await checkAndDeductMiraToken(db, 'me')).toMatchObject({ allowed: false, tokenLimit: 0 })
  getTenantCompanyByDbName.mockResolvedValueOnce({ ...company, isActive: false })
  await expect(readMiraTokens(db, 'me')).rejects.toMatchObject({ status: 403 })
  getTenantCompanyByDbName.mockResolvedValueOnce({ ...company, subscription: { plan: 'trial' }, miraTokens: { policyVersion: 2, trialStart: '2020-01-01' } })
  expect(await checkAndDeductMiraToken(db, 'me')).toMatchObject({ allowed: false, period: 'trial', tokenLimit: 0 })
})
