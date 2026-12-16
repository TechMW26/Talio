import { createHash } from 'node:crypto'
import { checkAndDeductMiraToken, redeemTalioVoiceChat } from '@/lib/miraChatStore.server'
import { verifyMiraBridgeCredential } from '@/lib/miraVoiceAgent.server'
jest.mock('@/lib/miraVoiceAgent.server', () => ({ verifyMiraBridgeCredential: jest.fn() }))
import { getMiraPlanPolicy } from '@/lib/miraPlanQuota.server'
jest.mock('@/lib/miraPlanQuota.server', () => ({ getMiraPlanPolicy: jest.fn(async () => ({ limit: 100, period: 'monthly' })) }))
test('native voice retries debit once and preserve balance even at the limit', async () => {
  let row = { _id: 'usage', user: 'me', month: '2026-10', tokensUsed: 99, tokenLimit: 100 }
  const tx = { get: async () => ({ isActive: true }), list: async () => ({ records: [row] }), replace: jest.fn(async (_collection, next) => { row = next }) }
  const database = { transaction: run => run(tx) }
  expect(await checkAndDeductMiraToken(database, 'me', '2026-10', 'call-1-turn-1')).toMatchObject({ allowed: true, tokensUsed: 100 })
  expect(await checkAndDeductMiraToken(database, 'me', '2026-10', 'call-1-turn-1')).toMatchObject({ allowed: true, tokensUsed: 100 })
  expect(await checkAndDeductMiraToken(database, 'me', '2026-10', 'call-1-turn-2')).toMatchObject({ allowed: false, tokensUsed: 100 })
  expect(tx.replace).toHaveBeenCalledTimes(1)
})
test('zero allowance blocks even replayed receipts after downgrade', async () => {
  getMiraPlanPolicy.mockResolvedValueOnce({limit: 0, period: 'monthly'})
  const tx = { get: async () => ({ isActive: true }), list: async () => ({ records: [{ tokensUsed: 1, tokenLimit: 9999, voiceTurnKeys: ['turn'] }] }), replace: jest.fn() }
  const result = await checkAndDeductMiraToken({ transaction: run => run(tx) }, 'me', '2026-11', 'turn')
  expect(result).toMatchObject({ allowed: false, tokenLimit: 0, tokensRemaining: 0 })
  expect(tx.replace).not.toHaveBeenCalled()
})
test('trial spending shares one ten-credit bucket across a UTC month boundary', async () => {
  const rows = new Map()
  const tx = { get: async () => ({ isActive: true }),
    list: async (_, { filters }) => ({ records: [rows.get(filters.find(f => f.field === 'month').value)].filter(Boolean) }),
    create: async (_, row) => rows.set(row.month, row), replace: async (_, row) => rows.set(row.month, row) }
  const db = { transaction: run => run(tx) }
  for (let i = 0; i < 11; i++) {
    getMiraPlanPolicy.mockResolvedValueOnce({limit: 10, period: 'trial'})
    expect((await checkAndDeductMiraToken(db, 'me', i < 5 ? '2026-12' : '2027-01')).allowed).toBe(i < 10)
  }
  expect([...rows.keys()]).toEqual(['trial'])
})

test('paid voice handoff still works at the limit, claims only the exact turn once, and never charges chat', async () => {
  const call = { jti: 'call', userId: 'me', databaseName: 'tenant', tokenId: 'session', authVersion: 1 }
  verifyMiraBridgeCredential.mockResolvedValue(call)
  const text = 'Show my tasks'
  const args = [{ _id: 'me', tokenId: 'session', authVersion: 1 }, { databaseName: 'tenant' }, { turn: 2, bridgeCredential: 'signed' }]
  let row = { _id: 'usage', tokensUsed: 100, voiceTurnKeys: ['call:2:' + createHash('sha256').update(text).digest('hex')] }
  const tx = { get: jest.fn(async () => ({ isActive: true })), list: async () => ({ records: [row] }), replace: jest.fn(async (_, next) => { row = next }) }
  const db = { transaction: run => run(tx) }
  tx.get.mockResolvedValueOnce({ isActive: false })
  await expect(redeemTalioVoiceChat(db, ...args, text)).rejects.toHaveProperty('status', 403)
  await expect(redeemTalioVoiceChat(db, ...args, 'Another request')).rejects.toHaveProperty('status', 403)
  await expect(redeemTalioVoiceChat(db, args[0], { databaseName: 'other' }, args[2], text)).rejects.toHaveProperty('status', 403)
  expect(await redeemTalioVoiceChat(db, ...args, text)).toMatchObject({ allowed: true, tokensUsed: 100, talioUsage: { voice: 1, chat: 0, unclassified: 99 } })
  await expect(redeemTalioVoiceChat(db, ...args, text)).rejects.toHaveProperty('status', 409)
  expect(tx.replace).toHaveBeenCalledTimes(1)
})
