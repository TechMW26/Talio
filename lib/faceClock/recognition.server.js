import { join } from 'node:path'
import { align, detect, guidance, SIDE } from './vision'
import { faceAngle, matchesPose } from './enrollment'

let loading
async function models() {
  const ort = require('onnxruntime-web')
  ort.env.wasm.numThreads = 1
  const load = file => ort.InferenceSession.create(join(process.cwd(), file), { executionProviders: ['wasm'], logSeverityLevel: 3 })
  return { ort, detector: await load('public/face-clock/yunet.onnx'), recognition: await load('models/face-clock/sface.onnx') }
}

export const failure = (reason, status = 422) => Object.assign(new Error(reason), { status, publicMessage: reason })
const retry = () => failure('Could not confirm one face. Try again in even light or use regular attendance.')
const similarity = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0)

export async function readScan(frames, turn = 0) {
  if (!Array.isArray(frames) || frames.length !== 3 || new Set(frames).size !== 3 ||
    frames.some(f => typeof f !== 'string' || f.length > 360000 || !f.startsWith('/9j/'))) throw retry()
  loading ||= models().catch(error => { loading = null; throw error })
  const { ort, detector, recognition } = await loading
  const samples = [], poses = []
  for (const frame of frames) {
    const image = require('sharp')(Buffer.from(frame, 'base64'), { limitInputPixels: SIDE * SIDE })
    const { data, info } = await image.removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true }).catch(() => { throw retry() })
    if (info.width !== SIDE || info.height !== SIDE || info.channels !== 3) throw retry()
    const faces = await detect(ort, detector, data, 3)
    if (guidance(faces)) throw retry()
    const { points } = faces[0]
    poses.push(turn ? (points[2][0] - points[0][0]) / (points[1][0] - points[0][0]) : faceAngle(points))
    const { fc1 } = await recognition.run({ data: new ort.Tensor('float32', align(data, points), [1, 3, 112, 112]) })
    const norm = Math.hypot(...fc1.data)
    if (!Number.isFinite(norm) || norm < 0.001) throw retry()
    const vector = Array.from(fc1.data, value => value / norm)
    if (samples.some(sample => !(similarity(vector, sample) >= 0.6))) throw retry()
    samples.push(vector)
  }
  // Enrollment uses front/left/right; a kiosk instead supplies a signed direction.
  if (!turn && !poses.every((angle, i) => matchesPose(i, angle, poses[0], 0.025))) {
    throw failure('Could not verify all three angles. Face forward, then turn slightly left and right.')
  }
  if (turn && (poses[0] - poses[2]) * turn < 0.055) throw failure('Turn slightly towards the arrow during the scan. Please try again.')
  return samples
}

// Each frame must independently identify the same account against its original
// enrollment. Extra samples refine ranking but can never replace the anchor.
export function identify(samples, profiles) {
  let winner, confident = true
  for (const sample of samples) {
    const ranked = profiles.map(profile => {
      const scores = profile.vectors.map(v => similarity(v, sample))
      const anchor = Math.max(...scores.slice(0, 3))
      return { profile, anchor, score: anchor * 0.75 + Math.max(...scores) * 0.25 }
    }).sort((a, b) => b.score - a.score)
    const best = ranked[0]
    if (!best || !(best.anchor >= 0.52) || !(best.score >= 0.55) ||
      (ranked[1] && best.score - ranked[1].score < 0.09) || (winner && best.profile !== winner)) throw retry()
    confident &&= best.anchor >= 0.72
    winner = best.profile
  }
  if (!winner) throw retry()
  return { winner, confident }
}

export function checkEnrollment(samples, profiles) {
  if (profiles.some(profile => profile.vectors.some(v => samples.some(sample => similarity(v, sample) >= 0.42)))) {
    throw failure('Enrollment requires review. Contact your administrator.', 409)
  }
}
