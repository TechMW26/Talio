const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const path = require('node:path')
const fs = require('node:fs')
const { handoffWindowsUpdate } = require('../../desktop-app/src/windowsUpdate')

function setup(onReady = jest.fn()) {
  const child = Object.assign(new EventEmitter(), {
    unref: jest.fn(), stdin: new PassThrough(), stdout: new PassThrough(),
  })
  const launch = jest.fn(() => child)
  const release = { version: '6.0.44', sha256: 'a'.repeat(64) }
  const controller = new AbortController()
  const directory = 'Talio update & 100% ready'
  const attempt = handoffWindowsUpdate(directory, release, onReady, controller.signal, launch)
  return { child, launch, release, directory, attempt, controller, onReady }
}

test('waits for the real helper handshake, never invoking a command interpreter', async () => {
  const { child, launch, release, directory, attempt, onReady } = setup()
  expect(launch).toHaveBeenCalledWith(path.join(directory, 'TalioUpdate.exe'),
    [String(process.pid), release.version, release.sha256],
    { cwd: directory, detached: true, stdio: ['pipe', 'pipe', 'ignore'] })
  child.stdout.write('REA')
  expect(onReady).not.toHaveBeenCalled()
  child.stdout.write('DY\r\n')
  await attempt
  expect(onReady).toHaveBeenCalledTimes(1)
  expect(child.stdin.read().toString()).toBe('INSTALL\n')
  expect(child.unref).toHaveBeenCalledTimes(1)
})

test.each(['exit', 'abort', 'spawn error', 'bad handshake', 'store error', 'timeout'])(
  'does not start setup on %s', async failure => {
    jest.useFakeTimers()
    try {
      const { child, attempt, controller } = setup(() => { throw Error('store full') })
      if (failure === 'exit') child.emit('exit', 1)
      if (failure === 'abort') controller.abort()
      if (failure === 'spawn error') child.emit('error', Error('denied'))
      if (failure === 'bad handshake') child.stdout.write('ERROR\n')
      if (failure === 'store error') child.stdout.write('READY\r\n')
      if (failure === 'timeout') jest.advanceTimersByTime(30001)
      await expect(attempt).rejects.toThrow()
      expect(child.stdin.read()).toBeNull()
      expect(child.unref).not.toHaveBeenCalled()
    } finally { jest.useRealTimers() }
  })

test('Windows never announces completion before the installer runs', () => {
  const source = fs.readFileSync('desktop-app/src/main.js', 'utf8')
  const handoff = source.slice(source.indexOf('await handoffWindowsUpdate'), source.indexOf('async function checkForUpdates'))
  expect(handoff).toContain("requestControlledShutdown('update'")
  expect(handoff).not.toContain('update-complete')
  expect(source).not.toMatch(/talio-update\.bat|tasklist \/FI/i)
})
