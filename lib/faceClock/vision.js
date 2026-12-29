// OpenCV Zoo YuNet (2023mar) uses BGR CHW, stride-relative boxes and five landmarks.
export const SIDE = 640
export const HOLD = 3000

function overlap(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h / (a.w * a.h + b.w * b.h - w * h) : 0
}

export async function detect(ort, model, pixels, channels) {
  const n = SIDE * SIDE
  const data = new Float32Array(n * 3)
  for (let i = 0, j = 0; i < n; i++, j += channels) {
    data[i] = pixels[j + 2]
    data[i + n] = pixels[j + 1]
    data[i + n * 2] = pixels[j]
  }
  const out = await model.run({ input: new ort.Tensor('float32', data, [1, 3, SIDE, SIDE]) })
  const candidates = []
  for (const stride of [8, 16, 32]) {
    const cls = out['cls_' + stride].data, obj = out['obj_' + stride].data
    const box = out['bbox_' + stride].data, kps = out['kps_' + stride].data
    const grid = SIDE / stride
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(cls[i] * obj[i])
      if (!(score >= 0.73)) continue
      const col = i % grid, row = Math.floor(i / grid)
      const w = Math.exp(box[4 * i + 2]) * stride, h = Math.exp(box[4 * i + 3]) * stride
      const x = (col + box[i * 4]) * stride - w / 2
      const y = (row + box[i * 4 + 1]) * stride - h / 2
      const points = Array.from({ length: 5 }, (_, j) => [
        (col + kps[i * 10 + j * 2]) * stride, (row + kps[i * 10 + j * 2 + 1]) * stride,
      ])
      candidates.push({ x, y, w, h, score, points })
    }
  }
  const faces = []
  for (const face of candidates.sort((a, b) => b.score - a.score)) {
    if (!faces.some(other => overlap(face, other) > 0.3)) faces.push(face)
    if (faces.length > 1) break
  }
  return faces
}

// The server re-checks frames the camera already accepted. JPEG compression shifts
// scores and landmarks a little, so it uses a looser bar (lenient) than the live camera.
export function guidance(faces, lenient = false) {
  if (!faces.length) return 'Step into the frame'
  if (faces.length > 1) return 'Only one person at a time'
  const { x, y, w, h, score, points } = faces[0]
  const slack = lenient ? 1 : 0
  if (w < 144 - 12 * slack) return 'Move closer'
  if (x < 8 - 8 * slack || y < 8 - 8 * slack || x + w > SIDE - 8 + 8 * slack || y + h > SIDE - 8 + 8 * slack) return 'Step back slightly'
  if (Math.abs(x + w / 2 - 320) > 105 + 20 * slack || Math.abs(y + h / 2 - 320) > 120 + 20 * slack) return 'Centre your face'
  if (score < 0.85 - 0.07 * slack || points[1][0] - points[0][0] < 44 - 6 * slack) return 'Face the camera in good light'
  return ''
}

// A lost frame, a different track or a backgrounded camera restarts the hold.
export function track(previous, faces, now) {
  if (guidance(faces)) return null
  const face = faces[0]
  const continued = previous && now - previous.last < 650 && overlap(face, previous.face) > 0.5
  return { face, last: now, start: continued ? previous.start : now }
}

// Similarity fit from the standard 112px SFace template to the camera plane.
// Resample RGB with bilinear interpolation, without saving a cropped image.
const template = [[38.2946,51.6963],[73.5318,51.5014],[56.0252,71.7366],[41.5493,92.3655],[70.7299,92.2041]]
const mean = (pts, i) => pts.reduce((sum, p) => sum + p[i], 0) / pts.length
export function align(rgb, points) {
  const cx = mean(template, 0), cy = mean(template, 1), px = mean(points, 0), py = mean(points, 1)
  let a = 0, b = 0, d = 0
  template.forEach(([u, v], i) => {
    const x = u - cx, y = v - cy, dx = points[i][0] - px, dy = points[i][1] - py
    a += x * dx + y * dy
    b += x * dy - y * dx
    d += x * x + y * y
  })
  a /= d
  b /= d
  const n = 112 * 112, result = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const u = i % 112 - cx, v = Math.floor(i / 112) - cy
    const x = px + a * u - b * v, y = py + b * u + a * v
    if (x < 0 || y < 0 || x >= SIDE - 1 || y >= SIDE - 1) continue
    const dx = x % 1, dy = y % 1
    for (let c = 0; c < 3; c++) {
      const j = (Math.floor(y) * SIDE + Math.floor(x)) * 3 + c, k = j + SIDE * 3
      result[i + n * c] = (1 - dy) * (rgb[j] * (1 - dx) + rgb[j+3] * dx) + dy * (rgb[k] * (1 - dx) + rgb[k+3] * dx)
    }
  }
  return result
}
