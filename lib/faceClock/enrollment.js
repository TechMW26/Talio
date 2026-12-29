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

// During setup a turn can briefly fail the live quality check (lower detector score,
// eyes closer together). Keep the captured angles for a short gap instead of restarting.
// A second face is never tolerated; the server still checks all three frames are one person.
export const SETUP_GRACE_MS = 1500
export function keepsSetupProgress(current, faces, now) {
  return Boolean(current) && faces.length <= 1 && now - current.last < SETUP_GRACE_MS
}

// Sample a continuous sweep, not three timed poses. Pick the most central,
// high-confidence frame in each short burst. Either direction can come first.
export function enrollmentStep(scan, face, now, capture) {
  const angle = faceAngle(face.points)
  const index = scan.frames.length
  let pose = index === 2 ? 3 - scan.firstSide : index
  if (index === 1 && matchesPose(2, angle, scan.front)) pose = 2
  if (!scan.burst || scan.burst.pose !== pose || now - scan.burst.last > 340) {
    scan.burst = { pose, count: 0, score: -Infinity, start: now }
  }
  const burst = scan.burst
  const aligned = matchesPose(pose, angle, scan.front) && Math.abs(angle - 0.5) <= 0.24
  if (!aligned) {
    scan.burst = null
  } else {
    const target = [0.5, 0.64, 0.36][pose]
    const score = face.score - Math.abs(angle - target)
    if (score > burst.score) {
      const frame = capture()
      if (!scan.frames.includes(frame)) Object.assign(burst, { score, angle, frame })
    }
    burst.count++
    burst.last = now
    if (burst.frame != null && burst.count >= 2 && now - burst.start >= (index ? 80 : 160)) {
      if (!index) scan.front = burst.angle
      if (index === 1) scan.firstSide = pose
      // The server expects front, left, right regardless of sweep direction.
      if (index === 2 && pose === 1) scan.frames.splice(1, 0, burst.frame)
      else scan.frames.push(burst.frame)
      scan.burst = null
    }
  }
  const next = scan.frames.length
  const turn = next === 1 ? -1 : next === 2 ? (scan.firstSide === 1 ? 1 : -1) : 0
  const prompt = turn < 0 ? 'Turn slightly left' : turn > 0 ? 'Turn slightly right' : 'Look straight ahead'
  return { turn, progress: next / 3, prompt }
}
