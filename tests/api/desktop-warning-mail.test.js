import nodemailer from 'nodemailer'
import { sendEmail } from '@/lib/mailer'

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }))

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
    expect(sendMail.mock.calls[2][0].envelope).toBeUndefined()
  } finally {
    process.env = env
  }
})
