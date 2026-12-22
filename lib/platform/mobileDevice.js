// A platform hint for UX and recent presence, never a substitute for authentication.
export function isMobileDevice(userAgent = '') {
  return !/electron|talio desktop/i.test(userAgent) &&
    /android|iphone|ipad|ipod|TalioMobile\/iOS|Macintosh.*Mobile\//i.test(userAgent)
}
