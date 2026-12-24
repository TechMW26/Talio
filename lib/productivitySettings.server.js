import { companyClock } from '@/lib/companyClock.server'
import { isScreenCaptureProtectedRole } from '@/lib/productivityPrivacy'
import { isWithinOfficeHours } from '@/lib/officeHours'

const COLLECTION = 'servicesettings'
const ID = 'productivity'

function settings(row) {
  const screenshotsEnabled = row?.screenshotsEnabled !== false
  return {
    screenshotsEnabled,
    allowClockedOutScreenshots: screenshotsEnabled && row?.allowClockedOutScreenshots === true,
    updatedAt: row?.updatedAt || null,
  }
}

export async function getProductivitySettings(database) {
  return settings(await database.get(COLLECTION, ID))
}

// Only the optional, visibly shared desktop session sends this header.
// Check the current assignment in the authenticated tenant, not a client employee ID.
export async function eligibleCaptureAsset(database, actor, policy, code) {
  if (!policy.screenshotsEnabled || !policy.allowClockedOutScreenshots ||
      isScreenCaptureProtectedRole(actor.role) || !code || !/^[ -~]{1,100}$/.test(code)) return null
  const user = await database.get('users', String(actor._id || actor.userId))
  const employeeId = user?.employeeId?._id || user?.employeeId
  if (!employeeId || user.isActive === false || !user.role || isScreenCaptureProtectedRole(user.role)) return null
  const { records } = await database.list('assets', {
    filters: [{ field: 'assetCodeNormalized', operator: '==', value: code.trim().toLowerCase() }], limit: 2,
  })
  const asset = records[0]
  if (records.length !== 1 || asset.category !== 'laptop' || asset.status !== 'assigned' ||
      String(asset.assignedTo?._id || asset.assignedTo) !== String(employeeId)) return null
  const employee = await database.get('employees', String(employeeId))
  const { company, timezone } = await companyClock(database, employee, user)
  const hours = isWithinOfficeHours(new Date(), { ...company, timezone })
  return hours.allowed && !hours.reason ? asset._id : null
}

export async function saveProductivitySettings(database, actor, enabled, outside) {
  if (actor.role !== 'admin') throw Object.assign(new Error('Only administrators can change screenshot capture'), { status: 403 })
  if (typeof enabled !== 'boolean') throw Object.assign(new Error('screenshotsEnabled must be a boolean'), { status: 400 })
  if (outside !== undefined && typeof outside !== 'boolean') throw Object.assign(new Error('allowClockedOutScreenshots must be a boolean'), { status: 400 })
  const actorId = String(actor._id || actor.userId)
  return database.transaction(async tx => {
    const currentActor = await tx.get('users', actorId)
    if (!currentActor || currentActor.isActive === false || currentActor.role !== 'admin') throw Object.assign(new Error('Administrator access is required'), { status: 403 })
    const current = await tx.get(COLLECTION, ID)
    const row = {
      ...current, _id: ID, screenshotsEnabled: enabled,
      allowClockedOutScreenshots: enabled && (outside ?? settings(current).allowClockedOutScreenshots),
      updatedAt: new Date(), updatedBy: actorId,
    }
    if (current) await tx.replace(COLLECTION, row)
    else await tx.create(COLLECTION, row)
    return settings(row)
  })
}
