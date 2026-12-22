// MainActivity appends this product token before the first page load.
// It identifies a session for display, not authentication or authorization.
export function hasTalioAndroidMarker(userAgent) {
  return /(?:^|\s)TalioMobile\/Android(?:\s|$)/i.test(userAgent)
}

export function isTalioAndroidApp() {
  // NativeBridge registers this port before navigation. The injected shell
  // script can run later, so don't depend on __talioShell or a logged-in token.
  return typeof window !== 'undefined' &&
    window === window.top &&
    window.location.origin === 'https://app.talio.in' &&
    hasTalioAndroidMarker(window.navigator.userAgent) &&
    typeof window.TalioNative?.postMessage === 'function'
}
