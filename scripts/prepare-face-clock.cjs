// Keep the camera runtime on Talio's origin. No CDN requests on a shared kiosk.
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const dest = path.join(root, 'public/face-clock/runtime')
fs.mkdirSync(dest, { recursive: true })
for (const file of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  fs.copyFileSync(path.join(root, 'node_modules/onnxruntime-web/dist', file), path.join(dest, file))
}
