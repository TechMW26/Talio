export async function faceRequest(data, slug, signal) {
  const headers = { 'Content-Type': 'application/json' }
  if (!slug) headers.Authorization = 'Bearer ' + localStorage.getItem('token')
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort, { once: true })
  const kioskTimeout = { status: 8000, begin: 7000, finish: 18000, receipt: 3000, confirm: 12000, cancel: 4000 }
  const timer = setTimeout(abort, slug ? (kioskTimeout[data.action] || 15000) : data.frames ? 60000 : 15000)
  let res, body
  try {
    res = await fetch(slug ? '/api/attendance' : '/api/attendance/face', {
      method: slug ? 'PUT' : 'POST', headers, body: JSON.stringify({ ...data, slug }), signal: controller.signal,
      credentials: 'same-origin', cache: 'no-store',
    })
    body = await res.json()
    if (!body || typeof body !== 'object') throw new Error('Empty response')
  } catch (error) {
    if (signal?.aborted) throw error
    if (slug) throw Object.assign(new Error('Could not reach Talio.'), { transient: true })
    if (controller.signal.aborted) throw new Error('Connection timed out. Check your connection and retry.')
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
  if (slug && data.action === 'finish' && res.status === 409 && body?.confirmation?.token) return body
  if (!res.ok) throw Object.assign(new Error(body.message || 'Please try again.'), {
    status: res.status, transient: res.status >= 500 || res.status === 408,
  })
  if (!slug && ['remove', 'disable'].includes(data.action)) {
    window.dispatchEvent(new Event('talio:face-changed'))
  }
  return body
}

// Never replay a punch. A lost response might mean the transaction already committed.
export async function submitClockAction(data, slug, signal, scanId, onChecking) {
  try {
    const result = await faceRequest(data, slug, signal)
    if (result.confirmation || result.cancelled || ['clock-in', 'clock-out'].includes(result.type)) return result
    throw Object.assign(new Error('Invalid clock response'), { transient: true })
  } catch (error) {
    if (!error.transient || signal.aborted) throw error
    if (data.action === 'cancel') return { cancelled: true }
    onChecking?.()
    for (const delay of [0, 900, 1800]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay))
      if (signal.aborted) throw error
      try {
        const { receipt } = await faceRequest({ action: 'receipt', id: scanId }, slug, signal)
        if (receipt) return receipt
      } catch (lookup) {
        if (!lookup.transient) throw lookup
      }
    }
    throw error
  }
}

export async function digestFrame(frame) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(frame))
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('')
}

export function position() {
  return new Promise((resolve, reject) => {
    const denied = error => {
      clearTimeout(timer)
      reject(error && error.code !== 1
        ? Object.assign(new Error('Waiting for a GPS signal…'), { transient: true })
        : new Error('Enable location access to use this clock.'))
    }
    const timer = setTimeout(() => denied({ code: 3 }), 13000)
    if (!navigator.geolocation) return denied()
    navigator.geolocation.getCurrentPosition(({ coords: { latitude, longitude, accuracy } }) => {
      clearTimeout(timer)
      resolve({ latitude, longitude, accuracy })
    }, denied, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 })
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
    throw Object.assign(new Error('Scanner could not load. Check your connection and retry.'), { transient: true })
  })
  return engine
}
