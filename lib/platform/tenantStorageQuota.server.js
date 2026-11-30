import { createHash } from 'node:crypto'
import { list, head } from '@vercel/blob'
import { getSuperadminStore, getTenantLegacyStorageBytes } from './firestoreSuperadmin.server'
import { getCompanyEntitlements } from '../planEntitlements'

const fail = (message, status = 409) => { throw Object.assign(new Error(message), { status, code: 'STORAGE_LIMIT' }) }
const key = pathname => createHash('sha256').update(pathname).digest('hex')

// Physical Blob bytes, including derivatives and in-flight upload reservations.
// Existing objects are inventoried once before the first controlled write.
export async function reserveTenantStorage(tenantId, pathname, bytes, { token = process.env.BLOB_READ_WRITE_TOKEN, tokenExpiresAt = null } = {}) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) fail('Upload size must be known before reserving storage', 400)
  if (!pathname.startsWith(`tenants/${tenantId}/`)) fail('Invalid tenant storage path', 403)
  const database = await getSuperadminStore()
  // An expired browser token can no longer recreate a deleted object. Only
  // then reclaim failed/pending uploads, after checking Blob itself.
  const pending = (await database.list('tenantstorageallocations', { filters: [
    { field: 'tenantId', operator: '==', value: tenantId },
    { field: 'state', operator: '==', value: 'pending-upload' },
    { field: 'tokenExpiresAt', operator: '<=', value: Date.now() },
  ], limit: 100 })).records
  for (const allocation of pending) {
    try {
      await head(allocation.pathname, { token })
      await database.transaction(async tx => {
        const current = await tx.get('tenantstorageallocations', allocation._id)
        if (current?.state === 'pending-upload') await tx.replace('tenantstorageallocations', { ...current, state: 'uploaded' })
      })
    } catch (error) {
      if (error?.name !== 'BlobNotFoundError') throw error
      await releaseTenantStorage(allocation.pathname, allocation.bytes)
    }
  }
  const companies = (await database.list('tenantcompanies', { filters: [{ field: 'databaseName', operator: '==', value: tenantId }], limit: 2 })).records
  if (companies.length !== 1) fail('Tenant storage configuration unavailable', 403)
  const companyId = companies[0]._id
  let baseline = 0
  if (!await database.get('tenantstoragequotas', tenantId)) {
    baseline = await getTenantLegacyStorageBytes(tenantId)
    let cursor
    do {
      const page = await list({ prefix: `tenants/${tenantId}/`, cursor, token, limit: 1000 })
      for (const blob of page.blobs) baseline += blob.size
      cursor = page.hasMore ? page.cursor : null
    } while (cursor)
    if (!Number.isSafeInteger(baseline) || baseline < 0) fail('Storage inventory requires reconciliation')
  }
  return database.transaction(async tx => {
    const company = await tx.get('tenantcompanies', companyId)
    const quota = await tx.get('tenantstoragequotas', tenantId)
    const reservation = await tx.get('tenantstorageallocations', key(pathname))
    if (!company?.isActive || company.databaseName !== tenantId) fail('Tenant unavailable', 403)
    if (reservation) fail('Upload path has already been used; prepare a fresh upload')
    const used = quota?.bytes ?? baseline
    const limit = getCompanyEntitlements(company).maxStorageGB * 1024 ** 3
    if (used + bytes > limit) fail('Company storage limit reached. Remove files or upgrade the plan.')
    const next = { _id: tenantId, bytes: used + bytes, updatedAt: new Date() }
    if (quota) await tx.replace('tenantstoragequotas', next)
    else await tx.create('tenantstoragequotas', next)
    await tx.create('tenantstorageallocations', { _id: key(pathname), tenantId, pathname, bytes, state: tokenExpiresAt ? 'pending-upload' : 'reserved', tokenExpiresAt, createdAt: new Date() })
    return { bytesUsed: next.bytes, limitBytes: limit }
  })
}

// Call only after Blob deletion succeeds. A tombstone makes repeated deletion
// idempotent; missing inventory is left untouched and bootstrapped next upload.
export async function releaseTenantStorage(pathname, actualBytes) {
  const tenantId = /^tenants\/([^/]+)\//.exec(pathname)?.[1]
  if (!tenantId) return
  const database = await getSuperadminStore()
  return database.transaction(async tx => {
    const quota = await tx.get('tenantstoragequotas', tenantId)
    const reservation = await tx.get('tenantstorageallocations', key(pathname))
    if (!quota || reservation?.state === 'deleted') return
    // Do not free bytes while a previously issued client token could put them
    // back. The next upload safely reclaims the reservation after expiry.
    if (reservation?.tokenExpiresAt > Date.now()) return
    const bytes = reservation?.bytes ?? actualBytes
    if (!Number.isSafeInteger(bytes) || bytes < 0) fail('Deleted storage requires reconciliation')
    await tx.replace('tenantstoragequotas', { ...quota, bytes: Math.max(0, quota.bytes - bytes), updatedAt: new Date() })
    const tombstone = { ...reservation, _id: key(pathname), tenantId, pathname, bytes, state: 'deleted', updatedAt: new Date() }
    if (reservation) await tx.replace('tenantstorageallocations', tombstone)
    else await tx.create('tenantstorageallocations', tombstone)
  })
}
