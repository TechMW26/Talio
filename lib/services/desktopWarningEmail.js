import { emailButton, emailDetailRow, emailDetailsTable, emailParagraph, wrapEmailTemplate } from '../emailTemplate.js'
import { getTimezone } from '../timezone.js'

const attendanceUrl = 'https://app.talio.in/dashboard/attendance'
const escapeHtml = value => value.replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c])

export function desktopWarningEmail(event, message, { firstName, timezone }) {
  const date = new Date(event.confirmedAt || event.createdAt)
  const when = new Intl.DateTimeFormat('en-IN', {
    timeZone: getTimezone(timezone), day: 'numeric', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'short',
  }).format(date)
  const name = typeof firstName === 'string' && firstName.trim().replace(/\s+/g, ' ')
  const greeting = name ? 'Hi ' + name + ',' : 'Hello,'
  const { title, outcome, reason, device, action } = message
  const subject = 'Attendance warning: ' + title
  const rule = 'Keep Talio Desktop open during your shift'
  const checkedOut = event.kind === 'quit' || event.checkedOut
  const accent = checkedOut ? '#b42318' : '#9a4908'
  const tint = checkedOut ? '#fff1ef' : '#fff7e6'
  const text = [
    subject, greeting, rule + '.', reason + ' ' + outcome + '.',
    'Recorded: ' + when + '\nApp: ' + device,
    'What to do now: ' + action, 'Review attendance: ' + attendanceUrl,
  ].join('\n\n')
  const html = wrapEmailTemplate({
    title: subject, preheader: outcome + '. ' + rule + '.', accentColor: accent,
    content: `
      <p style="margin:0 0 18px;color:${accent};font-size:12px;font-weight:700;letter-spacing:0.6px;">
        <strong style="color:#0f766e;font-size:20px;letter-spacing:0;">Talio</strong> &nbsp; / &nbsp; ATTENDANCE WARNING
      </p>
      <h1 style="margin:0 0 14px;font-size:23px;line-height:1.25;color:#142c3b;">${rule}</h1>
      <p style="margin:0 0 4px;font-size:14px;overflow-wrap:anywhere;">${escapeHtml(greeting)}</p>
      ${emailParagraph(reason)}
      <p style="margin:0 0 12px;padding:12px 14px;border-left:4px solid ${accent};background-color:${tint};color:${accent};font-size:15px;font-weight:700;">${outcome}.</p>
      ${emailDetailsTable(emailDetailRow('Recorded', when) + emailDetailRow('App', device))}
      <h2 style="margin:20px 0 6px;font-size:15px;color:#142c3b;">What to do now</h2>
      ${emailParagraph(action)}
      <div style="margin-top:18px;">${emailButton('Review attendance', attendanceUrl, '#0f766e')}</div>
    `,
  })
  return { subject, text, html }
}
