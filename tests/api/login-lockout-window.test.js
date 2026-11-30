jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))
jest.mock('@/lib/firebaseNotification', () => ({ sendNotificationToUser: jest.fn(async () => ({ success: true })) }))
import { getFirestoreTenantDatabase } from '@/lib/platform/firestoreApplication.server'
import { getNativeAuthRepository } from '@/lib/platform/firestoreAuth.server'

const MINUTE = 60_000
const LOCK_MS = 15 * MINUTE

async function repoWith(user) {
  const users = { u1: { _id: 'u1', isActive: true, ...user } }
  getFirestoreTenantDatabase.mockResolvedValue({
    async mutate(_collection, id, change) { users[id] = await change(users[id]); return users[id] },
  })
  return { repository: await getNativeAuthRepository('talio_company_test'), users }
}

describe('login lockout counts only recent wrong passwords', () => {
  test('5 wrong passwords in a row lock the account', async () => {
    const { repository } = await repoWith({})
    let result
    for (let i = 0; i < 5; i += 1) result = await repository.recordFailedLogin('u1', 5, LOCK_MS)
    expect(result.loginAttempts).toBe(5)
    expect(new Date(result.lockUntil).getTime()).toBeGreaterThan(Date.now())
  })

  test('old mistakes from yesterday do not count', async () => {
    const { repository } = await repoWith({ loginAttempts: 4, lastFailedLogin: new Date(Date.now() - 24 * 60 * MINUTE) })
    const result = await repository.recordFailedLogin('u1', 5, LOCK_MS)
    expect(result.loginAttempts).toBe(1)
    expect(result.lockUntil).toBeNull()
  })

  test('after a lock ends, one typo does not lock the account again', async () => {
    const { repository } = await repoWith({ loginAttempts: 5, lastFailedLogin: new Date(Date.now() - 10 * MINUTE), lockUntil: new Date(Date.now() - MINUTE) })
    const result = await repository.recordFailedLogin('u1', 5, LOCK_MS)
    expect(result.loginAttempts).toBe(1)
    expect(result.lockUntil).toBeNull()
  })

  test('recent mistakes still add up', async () => {
    const { repository } = await repoWith({ loginAttempts: 3, lastFailedLogin: new Date(Date.now() - 2 * MINUTE) })
    const result = await repository.recordFailedLogin('u1', 5, LOCK_MS)
    expect(result.loginAttempts).toBe(4)
    expect(result.lockUntil).toBeNull()
  })
})
