// Only the Windows worker requires separate installation. The heartbeat is
// bound to an authenticated login and an installation, never a renderer flag.
export const WATCHDOG_VERSION = '1.1.0'
export const WATCHDOG_DOWNLOAD = `/downloads/watchdog-${WATCHDOG_VERSION}/Talio-Watchdog-Setup.exe`
export const WATCHDOG_REQUIRED = 'Connect Talio Watchdog on your Windows desktop before clocking in.'
export const WATCHDOG_ENFORCED = true

export function workerReady(worker, userId, employeeId, device, now) {
  return !!worker && worker.state === 'running' && worker.userId === userId && worker.employeeId === employeeId &&
    worker._id === device.loginId && worker.deviceId === device.id && device.platform === 'win32' &&
    new Date(worker.expiresAt) > now && new Date(worker.lastSeen) <= now && +new Date(worker.lastSeen) > +now - 65000
}
