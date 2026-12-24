import { SIDE } from '@/lib/faceClock/vision'

// The preview is mirrored. Translate in source coordinates before zooming;
// clamp both axes so the circular window never exposes an empty edge.
export function portraitTransform(face) {
  if (!face) return ''
  const { x, y, w, h } = face
  const size = Math.min(SIDE, Math.max(w * 1.45, h * 1.26))
  const limit = (SIDE - size) / 2
  const shift = delta => Math.max(-limit, Math.min(limit, delta)) / SIDE * 100
  const dx = shift(x + w / 2 - SIDE / 2)
  const dy = shift(SIDE / 2 - (y + h * 0.46))
  return `scale(${SIDE / size}) translate(${dx}%, ${dy}%)`
}

// Display only. YuNet measures two eyes, the nose and two mouth corners.
// Fit the decorative facets to those anchors, never to the captured frames.
export function drawClockInScan(ctx, { w, h, points }) {
  const [left, right, nose, mouthL, mouthR] = points
  const angle = Math.atan2(right[1] - left[1], right[0] - left[0])
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const offset = ([u, v], dx, dy) => [
    u + dx * w * cos - dy * h * sin,
    v + dx * w * sin + dy * h * cos,
  ]
  const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const bridge = midpoint(left, right)
  const forehead = offset(bridge, 0, -0.29)
  const brow = offset(bridge, 0, -0.18)
  const lips = midpoint(mouthL, mouthR)
  const chin = offset(lips, 0, 0.13)
  const nodes = new Set()
  function path(...vertices) {
    ctx.moveTo(...vertices[0])
    for (const vertex of vertices.slice(1)) ctx.lineTo(...vertex)
    for (const vertex of vertices) nodes.add(vertex)
  }

  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineWidth = Math.max(0.85, w * 0.004)
  ctx.strokeStyle = 'rgba(65, 255, 200, .66)'
  ctx.beginPath()
  path(forehead, brow, bridge, nose)
  for (const [side, eye, mouth] of [[-1, left, mouthL], [1, right, mouthR]]) {
    const temple = offset(eye, side * 0.15, -0.21)
    const arch = offset(eye, side * 0.04, -0.09)
    const rim = offset(eye, side * 0.23, 0.01)
    const underEye = offset(eye, 0, 0.08)
    const cheek = offset(eye, side * 0.21, 0.17)
    const jaw = offset(mouth, side * 0.13, 0.02)
    const base = offset(mouth, -side * 0.04, 0.12)
    const nostril = offset(nose, side * 0.10, 0.03)
    path(forehead, temple, arch, brow)
    path(bridge, arch, rim, cheek, jaw, base, chin)
    path(rim, underEye, bridge)
    path(cheek, underEye, nostril, nose, mouth, base)
    path(nostril, mouth, jaw)
    path(underEye, jaw)
  }
  path(mouthL, mouthR)
  ctx.stroke()
  ctx.fillStyle = '#99ffe1'
  ctx.beginPath()
  const radius = Math.max(1.3, w * 0.008)
  for (const [u, v] of nodes) {
    ctx.moveTo(u + radius, v)
    ctx.arc(u, v, radius, 0, 2 * Math.PI)
  }
  ctx.fill()

  ctx.restore()
}
