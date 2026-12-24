import { HOLD } from './vision'

// Mirrored preview: the user's left is positive X in the raw camera image.
export function faceAngle([left, right, nose]) {
  // Project onto the eye line so tilting the head isn't counted as a turn.
  const dx = right[0] - left[0], dy = right[1] - left[1]
  return ((nose[0] - left[0]) * dx + (nose[1] - left[1]) * dy) / (dx * dx + dy * dy)
}

// Allow for a little landmark drift when the server decodes the JPEG.
export function matchesPose(index, angle, front, margin = 0) {
  if (index === 0) return Math.abs(angle - 0.5) <= 0.08 + margin
  const direction = index === 1 ? 1 : -1
  return (angle - front) * direction >= 0.1 - margin &&
    (angle - 0.5) * direction >= 0.08 - margin && Math.abs(angle - 0.5) <= 0.3 + margin
}

export function enrollmentStep(scan, face, now, capture) {
  const index = scan.frames.length
  const angle = faceAngle(face.points)
  const turn = [0, -1, 1][index]
  const aligned = matchesPose(index, angle, scan.front)
  if (!aligned) {
    scan.since = null
    scan.stable = 0
  } else {
    if (scan.since == null || Math.abs(scan.anchor - angle) > 0.055) {
      scan.since = now
      scan.anchor = angle
      scan.stable = 0
    }
    scan.stable++
  }
  const held = aligned ? Math.min(1, (now - scan.since) / (HOLD / 3)) : 0
  if (held === 1 && scan.stable >= 3) {
    if (!index) scan.front = angle
    scan.frames.push(capture())
    scan.since = null
    scan.stable = 0
  }
  const prompt = ['Look straight ahead', '← Turn slightly left', 'Turn slightly right →'][index]
  return {
    turn, progress: (index + held) / 3,
    prompt: aligned ? 'Hold still' : Math.abs(angle - 0.5) > 0.3 ? 'Turn back a little' : prompt,
  }
}
