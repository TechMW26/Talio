import { attendanceId, listAttendanceRecords } from '@/lib/platform/firestoreAttendance.server'
import { readFirestoreReferences } from '@/lib/platform/firestoreQueries.server'
import { REPORT_FIELDS } from '@/lib/teamScope'

const ids = values => values.flat().map(attendanceId).filter(Boolean)
const companiesOf = record => ids([record?.company, record?.companyId])
const active = record => record && record.isActive !== false && !record.deletedAt && !record.suspendedAt &&
  !['inactive', 'terminated', 'resigned', 'suspended', 'disabled', 'deleted'].includes(record.status)

export function warningAddress(value) {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) return null
  const address = value.trim().toLowerCase()
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(address) ? address : null
}

// Resolve current roles from the incident's tenant, never from the desktop or
// embedded contact details. A tenant can contain multiple company records.
export async function desktopWarningContext(database, user, employee) {
  if (!employee || (employee.userId && attendanceId(employee.userId) !== user._id)) return { cc: [] }
  const { records: companies } = await database.list('companies', { limit: 2 })
  const company = companiesOf(employee)[0] || companiesOf(user)[0] || (companies.length === 1 ? attendanceId(companies[0]) : '')
  const single = companies.length <= 1 && attendanceId(companies[0]) === company
  function sameCompany(...records) {
    const assigned = records.flatMap(companiesOf)
    return assigned.length ? assigned.every(id => id === company) : single
  }
  if (!sameCompany(employee, user)) return { cc: [] }
  // A missing timezone must not change who receives the warning, or vice versa.
  const [timezone, cc] = await Promise.all([
    companyTimezone(database, companies, company).catch(() => undefined),
    reportingCopies(database, user, employee, company, sameCompany).catch(() => {
      console.warn('[DesktopWatchdog] Reporting lookup unavailable; sending direct only')
      return []
    }),
  ])
  return { cc, timezone, firstName: employee.firstName }
}

async function companyTimezone(database, companies, company) {
  const record = companies.find(row => attendanceId(row) === company) || (company && await database.get('companies', company))
  return record?.timezone || record?.workingHours?.timezone ||
    (await database.list('companysettings', { limit: 1 })).records[0]?.timezone
}

async function reportingCopies(database, user, employee, company, sameCompany) {
  const [departments, teams] = await Promise.all([
    readFirestoreReferences(database, 'departments', ids([employee.department, employee.departments])),
    listAttendanceRecords(database, 'teams', [{ field: 'members', operator: 'array-contains', value: employee._id }]),
  ])
  const leads = new Set(ids(REPORT_FIELDS.map(field => employee[field])))
  const relevant = group => active(group) && companiesOf(group).every(id => id === company)
  for (const department of departments.values()) {
    if (relevant(department)) ids([department.head, department.heads]).forEach(id => leads.add(id))
  }
  for (const team of teams) {
    if (relevant(team)) ids([team.teamLeaders]).forEach(id => leads.add(id))
  }
  leads.delete(employee._id)
  if (!leads.size) return []
  const hr = await listAttendanceRecords(database, 'users', [{ field: 'role', operator: '==', value: 'hr' }])
  const people = await readFirestoreReferences(database, 'employees', [...leads, ...ids(hr.map(row => row.employeeId))])
  const accounts = new Map(hr.map(account => [account._id, account]))
  const leadIds = [...leads].filter(id => active(people.get(id)))
  const linkedIds = new Map(leadIds.map(id => [attendanceId(people.get(id).userId), id]).filter(([key]) => key))
  const known = await readFirestoreReferences(database, 'users', [...linkedIds.keys()])
  for (const [key, row] of known) {
    if (!row.employeeId || attendanceId(row.employeeId) === linkedIds.get(key)) accounts.set(key, row)
  }
  const unlinked = leadIds.filter(id => !people.get(id).userId)
  for (let i = 0; i < unlinked.length; i += 25) {
    const linked = await listAttendanceRecords(database, 'users', [
      { field: 'employeeId', operator: 'in', value: unlinked.slice(i, i + 25) },
    ])
    for (const row of linked) accounts.set(row._id, row)
  }
  const cc = new Set()
  let hasSupervisor = false
  for (const account of accounts.values()) {
    const id = attendanceId(account.employeeId) || linkedIds.get(account._id)
    const person = people.get(id)
    if (!active(account) || account._id === user._id || id === employee._id) continue
    if (id && (!active(person) || (person.userId && attendanceId(person.userId) !== account._id))) continue
    if (!sameCompany(account, person)) continue
    const email = warningAddress(account.email)
    if (!email || email === warningAddress(user.email)) continue
    if (leads.has(id)) hasSupervisor = true
    cc.add(email)
  }
  // HR alone is not a reporting relationship, even for senior or custom roles.
  return hasSupervisor ? [...cc] : []
}
