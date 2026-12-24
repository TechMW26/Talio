import { getTimezone } from '@/lib/timezone'

// Never use the first company in a multi-company tenant as another team's clock.
const idOf = value => value?._id || value

export async function companyClock(db, employee, account = {}) {
  const companyId = idOf(employee?.company || account.company || account.companyId)
  let company
  if (companyId) {
    company = await db.get('companies', String(companyId))
  } else {
    const { records, nextCursor } = await db.list('companies', { limit: 2 })
    if (records.length === 1 && !nextCursor) company = records[0]
  }
  const configured = company?.timezone || company?.workingHours?.timezone
  const defaults = configured ? null : (await db.list('companysettings', { limit: 1 })).records[0]
  return { company, defaults, timezone: getTimezone(configured || defaults) }
}

export async function accountTimezone(db, account) {
  const employeeId = idOf(account?.employeeId)
  const employee = employeeId ? await db.get('employees', String(employeeId)) : null
  return (await companyClock(db, employee, account || {})).timezone
}
