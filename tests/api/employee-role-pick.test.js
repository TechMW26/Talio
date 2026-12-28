import { pickSystemRole } from '../../lib/platform/firestoreEmployeeAccount.server'

test('role update accepts a live role from any company in the tenant', () => {
  const own = { _id: 'own', name: 'hr', company: 'a' }, sibling = { _id: 'sibling', name: 'hr', company: 'b' }
  const legacy = { _id: 'legacy', name: 'hr' }, removed = { _id: 'removed', name: 'hr', company: 'a', deletedAt: new Date() }
  expect(pickSystemRole([sibling, own], 'a')).toBe(own)
  expect(pickSystemRole([sibling, legacy], 'a')).toBe(legacy)
  expect(pickSystemRole([sibling], 'a')).toBe(sibling)
  expect(pickSystemRole([sibling], undefined)).toBe(sibling)
  expect(pickSystemRole([removed, sibling], 'a')).toBe(sibling)
  expect(pickSystemRole([removed], 'a')).toBeUndefined()
  expect(pickSystemRole([], 'a')).toBeUndefined()
})
