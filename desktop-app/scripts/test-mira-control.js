// Harmless real mouse/keyboard test against our own temporary Cocoa window.
const { execFileSync, spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { createControlTransport } = require('../src/miraControlTransport')
const root = path.resolve(__dirname, '..')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'talio-control-test-'))
const fixture = path.join(temp, 'mira-fixture')
execFileSync('xcrun', ['swiftc', path.join(__dirname, 'mira-control-fixture.swift'), '-o', fixture])
const child = spawn(fixture, [], { stdio: ['ignore', 'pipe', 'inherit'] })
const helper = process.argv[2] || path.join(root, `build/mira-control-${process.arch}`)
const transport = createControlTransport(helper, ['--serve'])
let output = '', started = false
const timeout = setTimeout(() => { child.kill(); process.exitCode = 1; console.error('Native test timed out') }, 20000)
const run = async action => {
  const state = await transport.request({ type: 'status' })
  if (!state.success || state.pid !== child.pid) throw new Error('Test window lost focus; refusing to inject input.')
  const result = await transport.request(action)
  if (!result.success) throw new Error(result.message)
}
child.stdout.on('data', async chunk => {
  output += chunk.toString()
  if (!started && output.includes('\n')) {
    started = true
    const points = JSON.parse(output.split('\n')[0])
    try {
      await new Promise(resolve => setTimeout(resolve, 500))
      await run({ type: 'click', ...points.field })
      await new Promise(resolve => setTimeout(resolve, 150))
      await run({ type: 'type', text: 'MIRA native smoke test' })
      await new Promise(resolve => setTimeout(resolve, 150))
      await run({ type: 'click', ...points.button })
    } catch (error) { console.error(error.message); child.kill(); process.exitCode = 1 }
    finally { transport.stop() }
  }
})
child.on('close', () => { clearTimeout(timeout); const passed = output.includes('\nPASS'); console.log(passed ? 'PASS: actual macOS click, typing, and verification button' : 'FAIL: native fixture did not verify the input'); if (!passed) process.exitCode = 1 })
