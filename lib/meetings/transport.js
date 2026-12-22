export function normalizeMeetingTransport(value) {
  return String(value || '').trim().toLocaleLowerCase()
}

export function usesManagedMeetingTransport() {
  return true
}

// LiveKit can wrap the signal server rejection in a ConnectionError.
// A minutes allowance is a project limit, not a permission or network failure.
export function isMeetingMinutesExhausted(error) {
  for (let cause = error, depth = 0; cause && depth < 4; cause = cause.cause, depth++) {
    if (cause.code === 'MEETING_MINUTES_EXHAUSTED') return true
    const message = typeof cause === 'string' ? cause : cause.message
    if (/connection[\s_-]+minutes?\b.{0,48}\b(exceeded|exhausted|reached)\b/i.test(message || '')) return true
  }
  return false
}

export function getManagedMeetingJoinError(error) {
  if (isMeetingMinutesExhausted(error)) {
    return 'The meeting service has run out of connection minutes. Ask your administrator to restore the allowance before joining again.'
  }
  if (error?.code === 'LIVEKIT_NOT_CONFIGURED') {
    return 'Talio Meet is temporarily unavailable. Ask an administrator to configure the meeting service.'
  }
  if (error?.code === 'NETWORK_ERROR' || error instanceof TypeError) {
    return 'The meeting service could not be reached. Check your connection and try again.'
  }
  return error?.message || 'The meeting could not be joined. Please try again.'
}
