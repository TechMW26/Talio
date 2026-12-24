// One sender is shared across tenants and serverless workers. Never store
// recipients, tenant IDs, mail contents or SMTP responses in this record.
const collection = 'mailtransportstate'
const key = 'background-smtp'
const minute = 60000

export function isSenderLimit(error) {
  return [421, 450, 451, 452].includes(error?.responseCode) &&
    /rate[ _-]?limit|sending limit|too many (messages|emails)|outbound quota/i.test(error.response || error.message || '')
}

export async function recordSenderLimit(system, now = new Date()) {
  return system.transaction(async tx => {
    const previous = await tx.get(collection, key)
    if (previous && new Date(previous.until) > now) return new Date(previous.until)
    const recent = previous && +now - +new Date(previous.until) < 60 * minute
    const minutes = recent ? Math.min(60, previous.minutes * 2) : 15
    const until = new Date(+now + minutes * minute)
    const record = { _id: key, until, minutes }
    if (previous) await tx.replace(collection, record)
    else await tx.create(collection, record)
    return until
  })
}

// When the main sender is cooling down after a refusal, returns until when.
export async function readSenderCooldown(system, now = new Date()) {
  const state = await system.get(collection, key)
  return state && new Date(state.until) > now ? new Date(state.until) : null
}

// After a refusal let just one worker probe first. Leave the remaining jobs
// queued with their retry budget intact. Resume gradually for the next hour.
export async function reserveQueuedMail(system, now = new Date()) {
  return system.transaction(async tx => {
    const state = await tx.get(collection, key)
    if (!state) return null
    const until = new Date(state.until)
    if (until > now) return until
    const elapsed = +now - +until
    if (elapsed >= 60 * minute) return null
    const next = new Date(state.next || state.until)
    if (next > now) return next
    const spacing = elapsed < minute ? minute : 3000
    await tx.replace(collection, { ...state, next: new Date(+now + spacing) })
    return null
  })
}
