import { join } from 'node:path'
import { align, detect, guidance, SIDE } from './vision'
import { faceAngle, matchesPose } from './enrollment'

let loading
async function models() {
  const ort = require('onnxruntime-web')
  ort.env.wasm.numThreads = 1
  const load = file => ort.InferenceSession.create(join(process.cwd(), file), { executionProviders: ['wasm'], logSeverityLevel: 3 })
  const [detector, recognition] = await Promise.all([load('public/face-clock/yunet.onnx'), load('models/face-clock/sface.onnx')])
  return { ort, detector, recognition }
}

// Start cold model initialization while the kiosk is still capturing frames.
export function prepareRecognition() {
  loading ||= models().catch(error => { loading = null; throw error })
  return loading
}

export const failure = (reason, status = 422) => Object.assign(new Error(reason), { status, publicMessage: reason })
const retry = () => failure('Could not confirm one face. Try again in even light or use regular attendance.')
const similarity = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0)

export async function readScan(frames, mode = 'enroll') {
  const captureError = () => mode === 'kiosk' ? retry() : failure('Keep your face in the circle and turn slowly. Try again.')
  if (!Array.isArray(frames) || frames.length !== 3 || new Set(frames).size !== 3 ||
    frames.some(f => typeof f !== 'string' || f.length > 360000 || !f.startsWith('/9j/'))) throw captureError()
  const decode = async frame => {
    const image = require('sharp')(Buffer.from(frame, 'base64'), { limitInputPixels: SIDE * SIDE })
    const { data, info } = await image.removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true }).catch(() => { throw captureError() })
    if (info.width !== SIDE || info.height !== SIDE || info.channels !== 3) throw captureError()
    return data
  }
  const [{ ort, detector, recognition }, images] = await Promise.all([prepareRecognition(), Promise.all(frames.map(decode))])
  const samples = [], poses = []
  for (const data of images) {
    const faces = await detect(ort, detector, data, 3)
    const hint = guidance(faces, true)
    if (hint) {
      if (mode === 'kiosk') throw retry()
      throw failure(faces.length ? hint + '. Try again.' : 'Face lost. Try again in even light.')
    }
    const { points } = faces[0]
    if (mode !== 'kiosk') poses.push(faceAngle(points))
    const { fc1 } = await recognition.run({ data: new ort.Tensor('float32', align(data, points), [1, 3, 112, 112]) })
    const norm = Math.hypot(...fc1.data)
    if (!Number.isFinite(norm) || norm < 0.001) throw captureError()
    const vector = Array.from(fc1.data, value => value / norm)
    if (samples.some(sample => !(similarity(vector, sample) >= 0.6))) throw captureError()
    samples.push(vector)
  }
  // Only enrollment requires multiple angles. Kiosk frames still have to agree.
  if (mode !== 'kiosk' && !poses.every((angle, i) => matchesPose(i, angle, poses[0], 0.025))) {
    throw failure('Could not verify all three angles. Face forward, then turn slightly left and right.')
  }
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
    if (!best || !(best.anchor > 0.60) || !(best.score > 0.60) ||
      (ranked[1] && best.score - ranked[1].score < 0.09) || (winner && best.profile !== winner)) throw retry()
    confident &&= best.anchor >= 0.72
    winner = best.profile
  }
  if (!winner) throw retry()
  return { winner, confident }
}

// Block only a face the kiosk could accept as someone else (identify needs > 0.60).
// Look-alike colleagues score below that and the kiosk keeps them apart by margin.
export function checkEnrollment(samples, profiles) {
  if (profiles.some(profile => profile.vectors.some(v => samples.some(sample => similarity(v, sample) >= 0.60)))) {
    throw failure('Enrollment requires review. Contact your administrator.', 409)
  }
}
