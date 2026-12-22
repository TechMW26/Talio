import { NextResponse } from 'next/server'
import { jwtVerify } from 'jose'
import { getAuthAndDatabase } from '@/lib/auth'
import { getMeetingDatabase, meetingFilter } from '@/lib/meetings/store.server'
import { checkTenantFeatureAccess } from '@/lib/companyFeatures.server'
import { refreshMeetingAvailability } from '@/lib/meetings/meetingAvailability.server'
import { getManagedMeetingJoinError, isMeetingMinutesExhausted } from '@/lib/meetings/transport'
import {
  createLiveKitParticipantToken,
  findParticipantActiveMeeting,
  getLiveKitConfig,
} from '@/lib/meetings/livekit.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function error(message, status, code, data) {
  return NextResponse.json({ success: false, message, code, ...(data ? { data } : {}) }, { status })
}

function providerUnavailable(cause, message, code) {
  if (isMeetingMinutesExhausted(cause)) {
    return error(getManagedMeetingJoinError(cause), 503, 'MEETING_MINUTES_EXHAUSTED')
  }
  return error(message, 503, code)
}

async function checkActiveMeeting({ database, databaseName, identity, roomId }) {
  let activeRoom
  try {
    activeRoom = await findParticipantActiveMeeting({
      databaseName,
      identity,
      excludeRoomId: roomId,
    })
  } catch (cause) {
    return providerUnavailable(
      cause,
      'Your active meeting status could not be verified. Please try again.',
      'MEETING_SAFETY_CHECK_UNAVAILABLE',
    )
  }

  if (!activeRoom) return null

  const activeMeeting = (await database.list('meetings', { filters: [meetingFilter('roomId', activeRoom.roomId)], limit: 1 })).records[0]
  return error(
    `You are already in ${activeMeeting?.title || 'another meeting'}. Leave it before joining a different meeting.`,
    409,
    'ACTIVE_MEETING_CONFLICT',
    {
      activeMeeting: {
        id: activeMeeting?._id ? String(activeMeeting._id) : null,
        roomId: activeRoom.roomId,
        title: activeMeeting?.title || 'Current meeting',
      },
    },
  )
}

async function readGuestSession(request) {
  const authorization = request.headers.get('authorization') || ''
  const token = authorization.startsWith('Guest ') ? authorization.slice(6) : null
  if (!token || !process.env.JWT_SECRET) return null
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(process.env.JWT_SECRET))
    return payload.type === 'meeting_guest' ? payload : null
  } catch {
    return null
  }
}

async function issueGuestToken(request, body, guest) {
  if (guest.roomId !== body.roomId || !guest.tenantDatabaseName || !guest.guestId) {
    return error('Guest session does not match this meeting', 403, 'GUEST_SESSION_MISMATCH')
  }
  const database = await getMeetingDatabase(guest.tenantDatabaseName)
  let meeting = (await database.list('meetings', { filters: [meetingFilter('roomId', body.roomId)], limit: 1 })).records[0]
  if (meeting && (meeting.type !== 'online' || meeting.isLinkActive === false || !meeting.guestAccess?.enabled)) meeting = null
  if (!meeting) return error('Meeting guest access is unavailable', 404, 'MEETING_NOT_FOUND')
  try { meeting = await refreshMeetingAvailability(database, meeting, guest.tenantDatabaseName) } catch (cause) { return providerUnavailable(cause, 'Meeting presence could not be checked. Please retry.', 'PRESENCE_UNAVAILABLE') }
  if (meeting.isLinkActive === false || ['completed', 'cancelled'].includes(meeting.status)) {
    return error('This meeting has ended', 410, 'MEETING_ENDED')
  }
  if (body.presenceOnly === true) return NextResponse.json({ success: true, data: { status: meeting.status, continuing: meeting.continuing } })
  const activeMeetingResponse = await checkActiveMeeting({
    database,
    databaseName: guest.tenantDatabaseName,
    identity: guest.guestId,
    roomId: meeting.roomId,
  })
  if (activeMeetingResponse) return activeMeetingResponse

  const credentials = await createLiveKitParticipantToken({
    databaseName: guest.tenantDatabaseName,
    roomId: meeting.roomId,
    identity: guest.guestId,
    name: guest.guestName,
    metadata: { type: 'guest', guestId: guest.guestId },
  })
  return NextResponse.json({ success: true, data: credentials })
}

export async function POST(request) {
  try {
    if (!getLiveKitConfig().configured) {
      return error('Managed meeting media is not configured', 503, 'LIVEKIT_NOT_CONFIGURED')
    }
    const body = await request.json()
    const roomId = String(body.roomId || '').trim()
    if (!roomId) return error('Meeting room ID is required', 400, 'VALIDATION_ERROR')

    const guest = await readGuestSession(request)
    if (guest) return issueGuestToken(request, body, guest)

    const auth = await getAuthAndDatabase(request)
    if (!auth.success) return error(auth.message || 'Unauthorized', 401, 'UNAUTHORIZED')
    const featureAccess = await checkTenantFeatureAccess(auth, { allOf: ['meetings'] })
    if (!featureAccess.success) return error(featureAccess.message, featureAccess.status, featureAccess.code)

    const database = await getMeetingDatabase(auth.tenant.databaseName)
    let meeting = (await database.list('meetings', { filters: [meetingFilter('roomId', roomId)], limit: 1 })).records[0]
    if (meeting && (meeting.type !== 'online' || meeting.isLinkActive === false)) meeting = null
    if (!meeting) return error('Meeting not found', 404, 'MEETING_NOT_FOUND')
    const employeeId = String(auth.user.employeeId?._id || auth.user.employeeId || '')
    const invited = meeting.invitees?.some((invitee) => String(invitee.employee) === employeeId)
    const organizer = String(meeting.organizer) === employeeId
    if (!organizer && !invited && !['admin', 'hr'].includes(auth.user.role)) {
      return error('You are not invited to this meeting', 403, 'NOT_INVITED')
    }
    try { meeting = await refreshMeetingAvailability(database, meeting, auth.tenant.databaseName) } catch (cause) { return providerUnavailable(cause, 'Meeting presence could not be checked. Please retry.', 'PRESENCE_UNAVAILABLE') }
    if (meeting.isLinkActive === false || ['completed', 'cancelled'].includes(meeting.status)) {
      return error('This meeting has ended', 410, 'MEETING_ENDED')
    }
    if (body.presenceOnly === true) return NextResponse.json({ success: true, data: { status: meeting.status, continuing: meeting.continuing } })

    const identity = `user_${auth.user.id || auth.user._id}`
    const activeMeetingResponse = await checkActiveMeeting({
      database,
      databaseName: auth.tenant.databaseName,
      identity,
      roomId: meeting.roomId,
    })
    if (activeMeetingResponse) return activeMeetingResponse

    const employee = auth.user.employeeId
      ? await database.get('employees', employeeId)
      : null
    const displayName = [employee?.firstName, employee?.lastName].filter(Boolean).join(' ') || auth.user.email
    const credentials = await createLiveKitParticipantToken({
      databaseName: auth.tenant.databaseName,
      roomId: meeting.roomId,
      identity,
      name: displayName,
      metadata: { type: 'employee', userId: String(auth.user.id || auth.user._id), employeeId },
    })
    return NextResponse.json({ success: true, data: credentials })
  } catch (cause) {
    console.error('[LiveKit token] Failed:', cause)
    return error('Failed to create meeting media session', 500, 'TOKEN_ERROR')
  }
}
