import nodemailer from 'nodemailer'
import { sendEmail } from '@/lib/mailer'
import { workflowStore } from '../helpers/firestoreWorkflowStore'
import { getSuperadminStore } from '@/lib/platform/firestoreSuperadmin.server'
import { reserveQueuedMail, recordSenderLimit, isSenderLimit } from '@/lib/services/smtpCooldown.server'

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }))
jest.mock('@/lib/platform/firestoreSuperadmin.server', () => ({ getSuperadminStore: jest.fn() }))

test('concurrent sender rejections open a single cooldown and one probe gets through', async () => {
  const system = workflowStore()
  const now = new Date()
  const limit = new Date(+now + 15 * 60000)
  expect(await Promise.all([recordSenderLimit(system, now), recordSenderLimit(system, now)])).toEqual([limit, limit])
  expect(await reserveQueuedMail(system, now)).toEqual(limit)
  const probes = await Promise.all([reserveQueuedMail(system, limit), reserveQueuedMail(system, limit)])
  expect(probes.filter(value => value === null)).toHaveLength(1)
  expect(await recordSenderLimit(system, limit)).toEqual(new Date(+limit + 30 * 60000))
  expect(isSenderLimit({ responseCode: 451, response: 'Temporary DNS failure' })).toBe(false)
  expect(isSenderLimit({ responseCode: 550, response: 'Recipient quota exceeded' })).toBe(false)
})

test('desktop mail uses visible CC, narrows only the SMTP retry envelope and never leaks CC into unrelated mail', async () => {
  const env = process.env
  process.env = { ...env, EMAIL_HOST: 'test.invalid', EMAIL_USER: 'sender@example.org', EMAIL_PASSWORD: 'mock', TALIO_LOCAL_ACCEPTANCE: '0' }
  const sendMail = jest.fn().mockResolvedValue({ messageId: 'test' })
  nodemailer.createTransport.mockReturnValue({ sendMail })
  const warning = { to: 'employee@example.org', cc: ['hr@example.org', 'lead@example.org'], subject: 'Warning', text: 'Test' }
  try {
    await sendEmail(warning)
    expect(sendMail.mock.calls[0][0]).toMatchObject(warning)
    expect(sendMail.mock.calls[0][0].envelope).toBeUndefined()
    await sendEmail({ ...warning, alreadyAccepted: [warning.to, warning.cc[0]] })
    expect(sendMail.mock.calls[1][0]).toMatchObject({ ...warning, envelope: { to: [warning.cc[1]] } })
    await sendEmail({ to: warning.to, subject: 'Login', text: 'Hello' })
    expect(sendMail.mock.calls[2][0].cc).toBeUndefined()
    const system = workflowStore()
    getSuperadminStore.mockResolvedValue(system)
    sendMail.mockRejectedValueOnce(Object.assign(new Error('private'), {
      responseCode: 451, response: '451 4.7.1 Ratelimit "example" exceeded for sender "private"',
    }))
    await expect(sendEmail(warning)).rejects.toMatchObject({
      message: 'SMTP sending limit reached; retry later', responseCode: 451, retryAt: expect.any(Date),
    })
    expect(await reserveQueuedMail(system)).toBeInstanceOf(Date)
    expect(sendMail.mock.calls[2][0].envelope).toBeUndefined()
  } finally {
    process.env = env
  }
})
