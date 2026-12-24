// A platform hint for UX and recent presence, never a substitute for authentication.
export function isMobileDevice(userAgent = '') {
  return !/electron|talio desktop/i.test(userAgent) &&
    /android|iphone|ipad|ipod|TalioMobile\/iOS|Macintosh.*Mobile\//i.test(userAgent)
}

// Classify the saved sign-in agent, not the heartbeat's platform field.
// Background Electron requests can identify themselves as node-fetch.
export function attendanceSessionClient(agent = '') {
  if (/\bElectron\/\d/i.test(agent) && /(?:^|\s)Talio(?:-desktop| Desktop)?(?:\/\d[\d.]*|\s|$)/i.test(agent)) return 'desktop'
  if (isMobileDevice(agent)) return /android/i.test(agent) ? 'android' : 'ios'
  return 'web'
}
