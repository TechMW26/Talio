import { sendPushToUser } from '@/lib/pushNotification'
import { sendMeetingInviteEmail, sendMeetingResponseEmail } from '@/lib/mailer'
import { createMeetingInvitationNotification } from '@/lib/actionableNotifications'
import { readFirestoreReferences } from '@/lib/platform/firestoreQueries.server'
import { meetingId } from './store.server'
import { emitSidebarCountsUpdated } from '@/lib/eventBus'

async function once(database, key, operation) {
  const claimed = await database.transaction(async tx => {
    if (await tx.get('meetingdeliveries', key)) return false
    await tx.create('meetingdeliveries', { _id: key, status: 'sending', createdAt: new Date() })
    return true
  })
  if (!claimed) return false
  try {
    await operation()
    await database.mutate('meetingdeliveries', key, record => ({ ...record, status: 'sent', updatedAt: new Date() }))
    return true
  } catch (error) {
    await database.mutate('meetingdeliveries', key, record => ({ ...record, status: 'unknown', updatedAt: new Date() })).catch(() => {})
    console.error('[Meeting delivery]', error.message)
    return false
  }
}
export async function deliverMeetingInvitations(database, meetings, organizer, { notifyOrganizer = true } = {}) {
  const ids = [...new Set(meetings.flatMap(meeting => meeting.invitees.map(invite => meetingId(invite.employee))))]
  const employees = await readFirestoreReferences(database, 'employees', ids)
  const userIds = [...new Set([organizer, ...employees.values()].filter(row => row.userId).map(row => meetingId(row.userId)))]
  await emitSidebarCountsUpdated({}, userIds, database.databaseName).catch(error => console.error('[Meeting] Sidebar refresh failed:', error.message))
  const baseUrl = process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
  // One scheduling action can create up to 45 dates. Notify once about
  // the series; every individual date remains available for RSVP and reminders.
  const groups = new Map()
  for (const meeting of meetings) {
    const key = meeting.recurrence?.seriesId || meeting._id
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(meeting)
  }
  for (const group of groups.values()) {
    group.sort((a, b) => new Date(a.scheduledStart) - new Date(b.scheduledStart))
    const recipients = new Map()
    if (notifyOrganizer) recipients.set(meetingId(organizer), group)
    for (const meeting of group) {
      for (const id of new Set(meeting.invitees.map(invite => meetingId(invite.employee)))) {
        if (!employees.has(id) || id === meetingId(organizer)) continue
        if (!recipients.has(id)) recipients.set(id, [])
        recipients.get(id).push(meeting)
      }
    }
    for (const [id, dates] of recipients) {
      const isOrganizer = id === meetingId(organizer)
      const employee = isOrganizer ? organizer : employees.get(id)
      const meeting = dates[0]
      const meetingTitle = dates.length > 1 ? `${meeting.title} (${dates.length} dates)` : meeting.title
      await deliverInvitation(database, meeting, meetingTitle, organizer, employee, isOrganizer, baseUrl, dates.length)
    }
  }
}

async function deliverInvitation(database, meeting, meetingTitle, organizer, employee, isOrganizer, baseUrl, occurrenceCount) {
  if (!isOrganizer && employee.userId) {
    const userId = meetingId(employee.userId)
    if (userId === meetingId(organizer.userId)) return
    const created = await once(database, `${meeting._id}-${userId}-action`, () => createMeetingInvitationNotification(database, {
      timezone: meeting.timezone, targetUserId: userId, meetingId: meeting._id, meetingTitle, organizerId: organizer._id,
      organizerName: `${organizer.firstName} ${organizer.lastName}`, startTime: meeting.scheduledStart,
      endTime: meeting.scheduledEnd, isRecurring: meeting.isRecurring, occurrenceCount,
    }))
    // The actionable invitation already lives in the bell. FCM only
    // transports it to devices; do not insert a second, generic inbox item.
    await once(database, `${meeting._id}-${userId}-push`, () => sendPushToUser(userId, {
      title: 'Meeting invitation', body: `${organizer.firstName} ${organizer.lastName} invited you to "${meetingTitle}"`,
    }, {
      database, skipPersistence: true, eventType: 'meeting-invite', clickAction: `/dashboard/meetings/${meeting._id}`,
      data: { meetingId: meeting._id, tag: `meeting-invite-${meeting._id}` },
    }))
    if (created) global.io?.to(`user:${userId}`).emit('meeting-invite', { meetingId: meeting._id, roomId: meeting.roomId, title: meeting.title })
  }
  if (employee.email) await once(database, `${meeting._id}-${employee._id}-email`, () => sendMeetingInviteEmail({
    timezone: meeting.timezone, to: employee.email, inviteeName: `${employee.firstName} ${employee.lastName}`,
    organizerName: isOrganizer ? 'You' : `${organizer.firstName} ${organizer.lastName}`, meetingTitle, meetingType: meeting.type,
    startTime: meeting.scheduledStart, endTime: meeting.scheduledEnd, location: meeting.location, description: meeting.description,
    meetingLink: meeting.type === 'online' ? `${baseUrl}/dashboard/meetings/room/${meeting.roomId}` : null,
    respondLink: `${baseUrl}/dashboard/meetings/${meeting._id}`,
  }))
}
export async function deliverMeetingChange(database, meeting, type, message) {
  const employees = await readFirestoreReferences(database, 'employees', (meeting.invitees || []).map(invite => meetingId(invite.employee)))
  await Promise.allSettled([...employees.values()].filter(row => row.userId).map(row => sendPushToUser(meetingId(row.userId), { title: `Meeting ${type}`, body: message }, { database, eventType: `meeting-${type}`, clickAction: `/dashboard/meetings`, data: { meetingId: meeting._id } })))
}
export async function deliverMeetingResponse(database, meeting, employee, status, reason) {
  const organizer = await database.get('employees', meetingId(meeting.organizer))
  if (!organizer) return
  if (organizer.userId && meeting.notifyOrganizer) {
    const body = meeting.invitees.length > 1
      ? `New responses for "${meeting.title}". Open the meeting to see who's attending.`
      : `${employee.firstName} ${employee.lastName}: ${status} "${meeting.title}"`
    await sendPushToUser(meetingId(organizer.userId), { title: 'Meeting response', body }, {
      database, eventType: 'meeting-response', clickAction: `/dashboard/meetings/${meeting._id}`,
      data: { meetingId: meeting._id, response: status, tag: `meeting-response-${meeting._id}` },
    }).catch(() => {})
  }
  if (organizer.email) await sendMeetingResponseEmail({ to: organizer.email, organizerName: `${organizer.firstName} ${organizer.lastName}`, inviteeName: `${employee.firstName} ${employee.lastName}`, meetingTitle: meeting.title, response: status, reason }).catch(() => {})
}
