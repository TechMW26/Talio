import { getFirestoreSystemDatabase } from '@/lib/platform/firestoreApplication.server'
import { collectFirestorePages, readFirestoreReferences } from '@/lib/platform/firestoreQueries.server'
import { getTenantBySlug } from '@/lib/tenantContext'
import { failure } from './recognition.server'

const listings = 'faceclocklistings'

export async function clockDirectory() {
  const db = await getFirestoreSystemDatabase()
  const rows = await collectFirestorePages(db, listings, {}, 10000)
  const companies = await readFirestoreReferences(db, 'tenantcompanies', rows.map(row => row._id))
  const result = []
  for (const row of rows) {
    const company = companies.get(String(row._id))
    if (!company?.isActive || company.databaseName !== row.databaseName ||
        ['suspended', 'paused', 'terminated'].includes(company.serviceStatus) ||
        !/^[a-z0-9][a-z0-9_-]{0,99}$/.test(company.slug || '')) continue
    result.push({ name: company.name, slug: company.slug })
  }
  return result.sort((a, b) => a.name.localeCompare(b.name))
}

// Resolve registry IDs exclusively from the authenticated tenant. An unlisted
// company can continue using its private link without appearing in search.
export async function manageListing(auth, listed) {
  if (auth.user.role !== 'admin') throw failure('Admin access required.', 403)
  const company = await getTenantBySlug(auth.tenant.companySlug)
  if (!company?.id || company.databaseName !== auth.tenant.databaseName) throw failure('Invalid organisation.', 403)
  const db = await getFirestoreSystemDatabase()
  const id = String(company.id)
  if (listed === undefined) return { listed: (await db.get(listings, id))?.databaseName === company.databaseName }
  if (typeof listed !== 'boolean') throw failure('Invalid listing option.', 400)
  if (listed && !(await auth.database.get('faceclock', 'config'))?.enabled) throw failure('Enable Face Clock first.', 409)
  await db.transaction(async tx => {
    const current = await tx.get(listings, id)
    if (listed && !current) await tx.create(listings, { _id: id, databaseName: company.databaseName })
    if (!listed && current) await tx.delete(listings, id)
  })
  return { listed }
}
