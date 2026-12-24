import { workflowStore } from '../helpers/firestoreWorkflowStore'
import { processMailOutbox, enqueueOutboxMail, MAIL_OUTBOX, MAX_OUTBOX_ATTEMPTS } from '@/lib/services/mailOutbox.server'

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }))
jest.mock('@/lib/platform/firestoreSuperadmin.server', () => {
  let n = 0
  return { getSuperadminStore: jest.fn(), newRecordId: () => `mail${++n}` }
})

const limitError = () => Object.assign(new Error('private'), { responseCode: 451, response: '451 4.7.1 Ratelimit "hostinger_out_ratelimit" exceeded' })
const baseEnv = { EMAIL_HOST: 'main.invalid', EMAIL_USER: 'info@talio.test', EMAIL_PASSWORD: 'x', TALIO_LOCAL_ACCEPTANCE: '0' }
const fallbackEnv = { EMAIL_FALLBACK_HOST: 'backup.invalid', EMAIL_FALLBACK_USER: 'noreply@talio.test', EMAIL_FALLBACK_PASSWORD: 'y' }
const mail = { to: 'employee@example.org', subject: 'Meeting invite', text: 'Hello', html: '<p>Hello</p>' }

let env
function load(extraEnv = {}) {
  jest.resetModules()
  process.env = { ...env, ...baseEnv, ...extraEnv }
  const nodemailer = require('nodemailer')
  const superadmin = require('@/lib/platform/firestoreSuperadmin.server')
  const system = workflowStore()
  superadmin.getSuperadminStore.mockResolvedValue(system)
  const main = jest.fn(), backup = jest.fn()
  nodemailer.createTransport.mockImplementation(({ host }) => ({ sendMail: host === 'backup.invalid' ? backup : main }))
  const mailer = require('@/lib/mailer')
  return { mailer, system, main, backup }
}

beforeEach(() => { env = process.env })
afterEach(() => { process.env = env })

describe('sendEmail fallback and queue', () => {
  test('main mailbox limit -> mail goes through the fallback mailbox with its own From', async () => {
    const { mailer, main, backup, system } = load(fallbackEnv)
    main.mockRejectedValueOnce(limitError())
    backup.mockResolvedValueOnce({ messageId: 'b1' })
    const result = await mailer.sendEmail(mail)
    expect(result).toMatchObject({ messageId: 'b1', transport: 'fallback' })
    expect(backup.mock.calls[0][0].from).toContain('noreply@talio.test')
    expect((await system.list('mailtransportstate')).records).toHaveLength(1)
  })

  test('while the main mailbox cools down, the fallback is used directly', async () => {
    const { mailer, main, backup } = load(fallbackEnv)
    main.mockRejectedValueOnce(limitError())
    backup.mockResolvedValue({ messageId: 'b' })
    await mailer.sendEmail(mail)
    await mailer.sendEmail(mail)
    expect(main).toHaveBeenCalledTimes(1)
    expect(backup).toHaveBeenCalledTimes(2)
  })

  test('no fallback + sending limit -> mail is queued in the outbox, not lost', async () => {
    const { mailer, main, system } = load()
    main.mockRejectedValueOnce(limitError())
    const result = await mailer.sendEmail(mail)
    expect(result).toMatchObject({ queued: true, accepted: [], rejected: [] })
    const [queued] = (await system.list(MAIL_OUTBOX)).records
    expect(queued).toMatchObject({ status: 'queued', to: mail.to, subject: mail.subject, html: mail.html, attempts: 0 })
    expect(JSON.stringify(queued)).not.toContain('hostinger_out_ratelimit')
  })

  test('queue: false keeps the old behaviour (caller retries itself)', async () => {
    const { mailer, main, system } = load()
    main.mockRejectedValueOnce(limitError())
    await expect(mailer.sendEmail({ ...mail, queue: false })).rejects.toMatchObject({ message: 'SMTP sending limit reached; retry later', responseCode: 451 })
    expect((await system.list(MAIL_OUTBOX)).records).toHaveLength(0)
  })

  test('mails with attachments are never queued', async () => {
    const { mailer, main, system } = load()
    main.mockRejectedValueOnce(limitError())
    await expect(mailer.sendEmail({ ...mail, attachments: [{ filename: 'a.pdf', content: 'x' }] })).rejects.toThrow('SMTP sending limit reached')
    expect((await system.list(MAIL_OUTBOX)).records).toHaveLength(0)
  })

  test('a permanent error (bad address) is not queued', async () => {
    const { mailer, main, system } = load()
    main.mockRejectedValueOnce(Object.assign(new Error('Mailbox unavailable'), { responseCode: 550 }))
    await expect(mailer.sendEmail(mail)).rejects.toThrow('Mailbox unavailable')
    expect((await system.list(MAIL_OUTBOX)).records).toHaveLength(0)
  })

  test('password reset and onboarding mails are never queued', () => {
    const source = require('node:fs').readFileSync(require('node:path').join(process.cwd(), 'lib/mailer.js'), 'utf8')
    for (const name of ['sendPasswordResetEmail', 'sendOnboardingEmail']) {
      const start = source.indexOf(`export async function ${name}(`)
      const body = source.slice(start, source.indexOf('export async function', start + 10))
      expect(body).toContain('queue: false')
    }
  })
})

describe('processMailOutbox recovery', () => {
  const now = new Date('2026-12-24T12:00:00Z')
  const queue = async (system, id, extra = {}) => {
    await enqueueOutboxMail(system, mail, { id, now: new Date(+now - 10 * 60000) })
    if (Object.keys(extra).length) await system.mutate(MAIL_OUTBOX, id, current => ({ ...current, ...extra }))
  }

  test('sends due mails and removes them', async () => {
    const system = workflowStore()
    await queue(system, 'm1'); await queue(system, 'm2')
    const send = jest.fn().mockResolvedValue({})
    expect(await processMailOutbox(system, send, { now })).toMatchObject({ found: 2, sent: 2 })
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: mail.to, subject: mail.subject, html: mail.html }))
    expect((await system.list(MAIL_OUTBOX)).records).toHaveLength(0)
  })

  test('a temporary failure reschedules with backoff and stops this run', async () => {
    const system = workflowStore()
    await queue(system, 'm1'); await queue(system, 'm2')
    const send = jest.fn().mockRejectedValue(limitError())
    expect(await processMailOutbox(system, send, { now })).toMatchObject({ rescheduled: 1, sent: 0 })
    expect(send).toHaveBeenCalledTimes(1)
    const first = await system.get(MAIL_OUTBOX, 'm1')
    expect(first).toMatchObject({ status: 'queued', attempts: 1 })
    expect(+new Date(first.nextAttemptAt)).toBe(+now + 5 * 60000)
  })

  test('gives up after the last attempt and removes the mail body', async () => {
    const system = workflowStore()
    await queue(system, 'm1', { attempts: MAX_OUTBOX_ATTEMPTS - 1 })
    await processMailOutbox(system, jest.fn().mockRejectedValue(limitError()), { now })
    const failed = await system.get(MAIL_OUTBOX, 'm1')
    expect(failed.status).toBe('failed')
    expect(failed.html).toBeUndefined()
    expect(failed.text).toBeUndefined()
  })

  test('expired mails are not sent', async () => {
    const system = workflowStore()
    await queue(system, 'm1', { expiresAt: new Date(+now - 1) })
    const send = jest.fn()
    expect(await processMailOutbox(system, send, { now })).toMatchObject({ expired: 1 })
    expect(send).not.toHaveBeenCalled()
    expect((await system.get(MAIL_OUTBOX, 'm1')).status).toBe('expired')
  })

  test('two workers at the same time send each mail once', async () => {
    const system = workflowStore()
    await queue(system, 'm1')
    const send = jest.fn().mockResolvedValue({})
    await Promise.all([processMailOutbox(system, send, { now }), processMailOutbox(system, send, { now })])
    expect(send).toHaveBeenCalledTimes(1)
  })
})
