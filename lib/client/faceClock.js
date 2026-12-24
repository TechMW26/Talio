export async function faceRequest(data, slug, signal) {
  const headers = { 'Content-Type': 'application/json' }
  if (!slug) headers.Authorization = 'Bearer ' + localStorage.getItem('token')
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, data.frames ? 60000 : 15000)
  let res, body
  try {
    res = await fetch(slug ? '/api/attendance' : '/api/attendance/face', {
      method: slug ? 'PUT' : 'POST', headers, body: JSON.stringify({ ...data, slug }), signal: controller.signal,
      credentials: 'same-origin', cache: 'no-store',
    })
    body = await res.json()
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) throw new Error('Connection timed out. Check your connection and retry.')
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
  if (slug && data.action === 'finish' && res.status === 409 && body?.confirmation?.token) return body
  if (!res.ok) throw Object.assign(new Error(body.message || 'Please try again.'), { status: res.status })
  if (!slug && ['remove', 'disable'].includes(data.action)) {
    window.dispatchEvent(new Event('talio:face-changed'))
  }
  return body
}

export async function digestFrame(frame) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(frame))
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('')
}

export function position() {
  return new Promise((resolve, reject) => {
    const denied = () => reject(new Error('Enable location access to use this clock.'))
    if (!navigator.geolocation) return denied()
    navigator.geolocation.getCurrentPosition(({ coords: { latitude, longitude, accuracy } }) =>
      resolve({ latitude, longitude, accuracy }), denied, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 })
  })
}

let engine
export function loadDetector() {
  if (!engine) engine = (async () => {
    const ort = await import(/* webpackIgnore: true */ '/face-clock/runtime/ort.wasm.min.mjs')
    ort.env.wasm.numThreads = 1
    ort.env.wasm.wasmPaths = '/face-clock/runtime/'
    const model = await ort.InferenceSession.create('/face-clock/yunet.onnx', { executionProviders: ['wasm'] })
    return { model, ort }
  })().catch(() => {
    engine = null
    throw new Error('Scanner could not load. Check your connection and reload.')
  })
  return engine
}
