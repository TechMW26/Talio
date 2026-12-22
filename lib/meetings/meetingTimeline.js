export const EMPTY_ROOM_GRACE_MS = 10 * 60 * 1000

// Use the same time boundaries for pagination and for cached cards in an open tab.
export function meetingTimeline(meeting, now = Date.now()) {
  if (meeting.status === 'cancelled') return { period: 'cancelled' }
  if (['completed', 'expired'].includes(meeting.status) || meeting.actualEnd ||
      (meeting.type === 'online' && meeting.isLinkActive === false)) {
    return { period: 'past' }
  }

  const start = new Date(meeting.scheduledStart).getTime()
  const end = new Date(meeting.scheduledEnd).getTime()
  const running = meeting.status === 'in-progress'
  // Occupied online rooms can run overtime. Keep the existing rejoin window,
  // but don't treat a stale "in-progress" status alone as proof of a live room.
  if (running && meeting.type === 'online') {
    if (meeting.roomEmptySince) {
      const until = new Date(meeting.roomEmptySince).getTime() + EMPTY_ROOM_GRACE_MS
      return until > now ? { period: 'now', changesAt: until } : { period: 'past' }
    }
    if (meeting.continuing || meeting.roomParticipantCount > 0) return { period: 'now' }
  }
  if (end <= now) return { period: 'past' }
  if (!running && start > now) return { period: 'upcoming', changesAt: start }
  if (end > now && (running || start <= now)) return { period: 'now', changesAt: end }
  return { period: 'past' }
}
