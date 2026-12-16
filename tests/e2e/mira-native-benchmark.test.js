// Opt-in, interactive macOS benchmark. Run only with the desktop idle.
// MIRA_BENCH_HELPER=/absolute/path/to/mira-control npx jest --runInBand tests/e2e/mira-native-benchmark.test.js
import { executeMiraComputerTask } from '@/lib/miraComputerClient'
import { createMiraComputer } from '../../desktop-app/src/miraComputer'
import { createAgentS } from '../../desktop-app/src/miraAgentS'
import { DESKTOP_PLANNING_POLICY } from '../../desktop-app/src/miraActionPlan'
import { validateAgentSMessages } from '@/lib/ai/agentSProxy'
import { createControlTransport } from '../../desktop-app/src/miraControlTransport'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { performance } from 'node:perf_hooks'

const helper = process.env.MIRA_BENCH_HELPER
const interactive = process.platform === 'darwin' && helper ? test : test.skip
interactive('real native click, type, submit to disposable fixture, and verify', async () => {
  const fixture = join(mkdtempSync(join(tmpdir(), 'mira-verify-')), 'fixture')
  execFileSync('xcrun', ['swiftc', 'desktop-app/scripts/mira-control-fixture.swift', '-o', fixture])
  const app = spawn(fixture, ['--benchmark'], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: app.stdout })[Symbol.asyncIterator]()
  const next = async () => JSON.parse((await lines.next()).value)
  const previous = global.window
  const originalFetch = global.fetch
  let pipe, handle
  try {
    const { field, button, width, height } = await next()
    const click = p => ({ type: 'click', x: p.x / (width - 1), y: p.y / (height - 1) })
    const sample = async (command = 'observe') => {
      app.stdin.write(command + '\n')
      const state = await next()
      if (!state.active) throw new Error('Test window lost focus. Stopping.')
      return state
    }
    // Activation is asynchronous. Do not attempt any input until confirmed.
    for (let attempt = 0; attempt < 30; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 100))
      app.stdin.write('ready\n')
      if ((await next()).active) break
    }
    const contents = { mainFrame: { url: 'https://app.talio.in/dashboard' } }
    const event = { sender: contents, senderFrame: contents.mainFrame }
    const window = { webContents: contents, isDestroyed: () => false }
    const times = [], first = [], coldPlanner = [], warmPlanner = [], prep = []
    const python = process.env.MIRA_BENCH_PYTHON
    for (let round = 0; round < (python ? 18 : 10); round++) {
      const useWorker = round === 10 || round >= 13, useAccessibility = round === 11
      const warm = useWorker && round % 2 === 1
      const stopAfterClick = round === 12
      const controller = new AbortController()
      await sample('reset')
      pipe = createControlTransport(helper, ['--serve'])
      let state, step = 0, initial
      const status = async () => {
        const value = await pipe.request({ type: 'status' })
        if (!value.success || !value.accessibility || value.pid !== app.pid || !value.frame ||
            (initial && JSON.stringify(Object.entries(initial).sort()) !== JSON.stringify(Object.entries(value.frame).sort()))) {
          throw new Error('Fixture unavailable, moved or no longer focused.')
        }
        initial ||= value.frame
        return value
      }
      const agentS = useWorker
        ? createAgentS({ packaged: false }, (_file, _args, options) => spawn(python, ['-B', 'desktop-app/agent-s/worker.py'], options))
        : { begin: async () => {}, stop() {}, predict }
      const preparing = performance.now()
      if (warm) {
        expect(await agentS.warm(DESKTOP_PLANNING_POLICY)).toBe(true)
        prep.push(Math.round(performance.now() - preparing))
        expect(step).toBe(0)
        expect(state).toBeUndefined()
      }
      const started = performance.now()
      async function predict() {
        if (step === 0) { step++; return { action: click(field) } }
        if (step === 1 && state.focused) { step++; return { action: { type: 'type', text: 'MIRA native smoke test' } } }
        if (step === 2 && state.typed) { step++; return { action: click(button) } }
        return { done: step === 3 && state.verified, question: 'Fixture did not verify the expected change.' }
      }
      // Also exercise the real Agent S Python process, without a network
      // request. Reject every URL other than the expected internal relay.
      global.fetch = async (url, options) => {
        if (!useWorker || url !== '/api/ai/mira-agent-s') throw new Error('Unexpected provider request')
        const { messages } = JSON.parse(options.body)
        validateAgentSMessages(messages)
        if (messages.flatMap(m => m.content).filter(p => p.type === 'image_url').length !== 1) throw new Error('Stale image in IPC')
        const { action, done } = await predict()
        const command = done ? 'agent.done("Verified")' : action.type === 'type'
          ? 'agent.type("MIRA native smoke test")' : 'agent.click(' + action.x + ', ' + action.y + ')'
        return { ok: true, json: async () => ({ success: true, text: '```python\n' + command + '\n```' }) }
      }
      handle = createMiraComputer({
        platform: 'darwin', store: { get: () => true },
        systemPreferences: { getMediaAccessStatus: () => 'granted', isTrustedAccessibilityClient: () => true },
        globalShortcut: { register: () => true, unregister() {} },
        screen: { getCursorScreenPoint: () => field, getDisplayNearestPoint: () => ({ id: 1, bounds: { x: 0, y: 0, width, height } }) },
        desktopCapturer: { getSources: async () => {
          state = await sample()
          const bytes = Buffer.from(state.image, 'base64')
          return [{ display_id: '1', thumbnail: { isEmpty: () => false, toJPEG: () => bytes } }]
        } },
        runControl: async action => {
          if (action.type === 'status') return status()
          if (action.type === 'prepare_window') return { success: true }
          await status()
          if (!['click', 'type', 'ui_elements'].includes(action.type) &&
              !(useAccessibility && action.type === 'ax_action' && action.operation === 'focus')) throw new Error('Unexpected test input')
          if (action.type === 'click' && ![field, button].some(p => Math.abs(p.x - action.x) <= 1 && Math.abs(p.y - action.y) <= 1)) throw new Error('Outside test controls')
          if (action.type === 'type' && (!(await sample()).focused || action.text !== 'MIRA native smoke test')) throw new Error('Unsafe test typing')
          if (round < 10 && action.type === 'click' && step === 1) first.push(performance.now() - started)
          return pipe.request({ ...action, expectedPid: app.pid })
        },
        // Hold inference constant. Only fixture feedback advances the plan.
        agentS,
      })
      global.window = { dispatchEvent() {}, electronAPI: { computerTask: async input => {
        const reply = await handle(event, window, 'https://app.talio.in', input)
        if (stopAfterClick && input.operation === 'act' && reply.success) controller.abort()
        return reply
      } } }
      const pending = executeMiraComputerTask(useAccessibility ? 'Focus the search field' : 'Verify the isolated input field', { token: 'fixture', signal: controller.signal })
      if (stopAfterClick) {
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
        expect(await sample()).toMatchObject({ focused: true, typed: false, verified: false })
        expect(step).toBe(1)
        pipe.stop()
        continue
      }
      const result = await pending
      const elapsed = performance.now() - started
      if (round < 10) times.push(elapsed)
      else if (useWorker) (warm ? warmPlanner : coldPlanner).push(Math.round(elapsed))
      else console.log('AX search focus, ms', Math.round(elapsed))
      expect(result).toMatchObject({ success: true, verified: true })
      if (useAccessibility) {
        expect(state).toBeUndefined() // No capture, no model.
        expect((await sample()).focused).toBe(true)
        const keys = ['next_tab', 'previous_tab', 'zoom_in', 'zoom_out', 'page_up', 'page_down', 'find', 'new_tab']
        const checks = []
        for (const key of keys) {
          const started = performance.now()
          const { windowId } = await status()
          const sent = await pipe.request({ type: 'key', key, expectedPid: app.pid, expectedWindowId: windowId })
          expect(sent.success).toBe(true)
          expect((await sample()).shortcutCount).toBe(checks.length + 1)
          checks.push(Math.round(performance.now() - started))
        }
        expect(await pipe.request({ type: 'key', key: 'find', expectedPid: -1 })).toMatchObject({ success: false, notExecuted: true })
        console.log('Native key to observed fixture receipt, ms', checks)
      } else expect((await sample()).verified).toBe(true)
      pipe.stop()
    }
    const percentiles = list => {
      const sorted = [...list].sort((a, b) => a - b)
      return { median: Math.round((sorted[4] + sorted[5]) / 2), p95: Math.round(sorted[9]) }
    }
    expect(first).toHaveLength(times.length)
    if (python) console.log('Python planner, ms (setup excluded from warm command)', { coldPlanner, warmPlanner, prep })
    console.log({ verifiedRuns: times.length, firstDispatchMs: percentiles(first), totalMs: percentiles(times), coldFirstMs: Math.round(first[0]) })
  } finally {
    await handle?.stop()
    pipe?.stop()
    app.kill()
    global.fetch = originalFetch
    global.window = previous
  }
}, 90000)
