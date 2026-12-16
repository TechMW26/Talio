// Read-only: compare foreground checks; never log the app, window, or cursor.
// node desktop-app/scripts/benchmark-mira-control.cjs [path-to-mac-helper]
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { performance } = require('node:perf_hooks')
const path = require('node:path')
const { createControlTransport } = require('../src/miraControlTransport')
const run = promisify(execFile)
const helper = process.argv[2] || path.join(__dirname, '..', 'build', 'mira-control-' + process.arch)
const action = { type: 'status' }
const pct = (values, p) => +[...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1].toFixed(1)

async function main() {
  const samples = Object.fromEntries(['oneShot', 'perTask'].map(k => [k, { first: [], repeat: [], eight: [] }]))
  for (let round = 0; round < 6; round++) {
    for (const mode of round % 2 ? ['perTask', 'oneShot'] : ['oneShot', 'perTask']) {
      const pipe = createControlTransport(helper, ['--serve'])
      const samplesForMode = samples[mode]
      const start = performance.now()
      try {
        for (let i = 0; i < 8; i++) {
          const tick = performance.now()
          const status = mode === 'perTask' ? await pipe.request(action)
            : JSON.parse((await run(helper, [JSON.stringify(action)], { timeout: 12000 })).stdout)
          if (!status.success || !status.accessibility) throw new Error('Benchmark needs an unlocked Mac with Accessibility enabled.')
          samplesForMode[i ? 'repeat' : 'first'].push(performance.now() - tick)
        }
        samplesForMode.eight.push(performance.now() - start)
      } finally { pipe.stop() }
    }
  }
  console.table(Object.fromEntries(Object.entries(samples).map(([mode, s]) => [mode, {
    firstMedianMs: pct(s.first, .5), repeatMedianMs: pct(s.repeat, .5),
    repeatP95Ms: pct(s.repeat, .95), eightChecksMedianMs: pct(s.eight, .5),
  }])))
}
main().catch(error => { console.error(error.message); process.exitCode = 1 })
