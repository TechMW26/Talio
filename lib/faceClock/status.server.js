import { isEncryptedSecret } from '@/lib/secretEncryption'

// No independent boolean to backfill or invalidate when a profile is removed.
export function faceDataStatus(user, profile) {
  const employeeId = String(user.employeeId?._id || user.employeeId || '')
  return employeeId && profile?._id === employeeId && profile.userId === String(user._id) &&
    profile.consentAt && isEncryptedSecret(profile.template) ? 'complete' : 'incomplete'
}
