// Outbox for system mails that could not be delivered right away (sending
// limit, mail server down). The cron job retries them later, so a mail is
// not lost when Hostinger refuses it for a while.
//
// Only mails without attachments and without secrets are queued: password
// reset links and onboarding credentials keep their own handling.

export const MAIL_OUTBOX = 'mailoutbox'
export const MAX_OUTBOX_ATTEMPTS = 8
const minute = 60000
const DEFAULT_TTL_MINUTES = 24 * 60
const CLAIM_MINUTES = 10
const BODY_LIMIT = 900000

// 5, 10, 20, 40, 60, 60 ... minutes
export function outboxRetryDelayMinutes(attempts) {
  return Math.min(60, 5 * 2 ** Math.max(0, attempts - 1))
}

export function isTemporaryMailError(error) {
  const code = Number(error?.responseCode)
  if (code >= 400 && code < 500) return true
  return ['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNRESET', 'EDNS', 'EMESSAGE'].includes(error?.code) && !(code >= 500)
}

export function canQueueMail({ attachments, html, text }) {
  if (Array.isArray(attachments) && attachments.length) return false
  return String(html || '').length + String(text || '').length <= BODY_LIMIT
}

function safeError(error) {
  const code = error?.responseCode ? `${error.responseCode} ` : ''
  return `${code}${String(error?.message || 'Delivery failed')}`.replace(/\s+/g, ' ').slice(0, 200)
}

export async function enqueueOutboxMail(system, mail, { error, retryAt, ttlMinutes = DEFAULT_TTL_MINUTES, now = new Date(), id } = {}) {
  const firstTry = retryAt && new Date(retryAt) > now ? new Date(retryAt) : new Date(+now + outboxRetryDelayMinutes(1) * minute)
  const record = {
    _id: id,
    status: 'queued',
    to: mail.to,
    ...(mail.cc?.length ? { cc: mail.cc } : {}),
    ...(mail.alreadyAccepted?.length ? { alreadyAccepted: mail.alreadyAccepted } : {}),
    subject: mail.subject || '',
    ...(mail.text ? { text: mail.text } : {}),
    ...(mail.html ? { html: mail.html } : {}),
    attempts: 0,
    nextAttemptAt: firstTry,
    expiresAt: new Date(+now + ttlMinutes * minute),
    lastError: error ? safeError(error) : null,
    createdAt: now,
    updatedAt: now,
  }
  await system.create(MAIL_OUTBOX, record)
  return record
}

// Take one queued mail for this worker. The claim moves nextAttemptAt ahead,
// so a crashed worker's mail is picked up again after CLAIM_MINUTES.
async function claimOutboxMail(system, id, now) {
  return system.transaction(async tx => {
    const current = await tx.get(MAIL_OUTBOX, id)
    if (!current || current.status !== 'queued' || new Date(current.nextAttemptAt) > now) return null
    if (new Date(current.expiresAt) <= now) {
      await tx.replace(MAIL_OUTBOX, { ...withoutBody(current), status: 'expired', updatedAt: now })
      return { expired: true }
    }
    const claimed = { ...current, attempts: (current.attempts || 0) + 1, nextAttemptAt: new Date(+now + CLAIM_MINUTES * minute), updatedAt: now }
    await tx.replace(MAIL_OUTBOX, claimed)
    return claimed
  })
}

function withoutBody(record) {
  const { text, html, ...rest } = record
  return rest
}

export async function processMailOutbox(system, send, { now = new Date(), limit = 20, deadline = Date.now() + 60000, pause = 0 } = {}) {
  const result = { found: 0, sent: 0, rescheduled: 0, failed: 0, expired: 0 }
  const { records } = await system.list(MAIL_OUTBOX, {
    filters: [{ field: 'status', operator: '==', value: 'queued' }, { field: 'nextAttemptAt', operator: '<=', value: now }],
    orderBy: [{ field: 'nextAttemptAt', direction: 'asc' }],
    limit,
  })
  result.found = records.length
  for (const row of records) {
    if (Date.now() > deadline) break
    const claimed = await claimOutboxMail(system, row._id, now)
    if (!claimed) continue
    if (claimed.expired) { result.expired++; continue }
    let sent = false
    try {
      await send({ to: claimed.to, cc: claimed.cc, alreadyAccepted: claimed.alreadyAccepted, subject: claimed.subject, text: claimed.text, html: claimed.html })
      sent = true
      result.sent++
      await system.transaction(tx => tx.delete(MAIL_OUTBOX, claimed._id))
    } catch (error) {
      // Delivered, but the record could not be removed: never send it twice.
      if (sent) {
        await system.mutate(MAIL_OUTBOX, claimed._id, current => ({ ...withoutBody(current), status: 'sent', updatedAt: new Date() })).catch(() => {})
        continue
      }
      const final = claimed.attempts >= MAX_OUTBOX_ATTEMPTS || !isTemporaryMailError(error)
      const later = error?.retryAt && new Date(error.retryAt) > now ? new Date(error.retryAt) : new Date(+now + outboxRetryDelayMinutes(claimed.attempts) * minute)
      await system.mutate(MAIL_OUTBOX, claimed._id, current => final
        ? { ...withoutBody(current), status: 'failed', lastError: safeError(error), updatedAt: new Date() }
        : { ...current, nextAttemptAt: later, lastError: safeError(error), updatedAt: new Date() })
      result[final ? 'failed' : 'rescheduled']++
      // The sender is refusing mail: leave the rest queued for the next run.
      if (!final) break
    }
    if (pause) await new Promise(resolve => setTimeout(resolve, pause))
  }
  return result
}
