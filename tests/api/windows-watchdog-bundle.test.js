/** @jest-environment node */
const { EventEmitter } = require('node:events')
const { createWindowsWatchdog } = require('../../desktop-app/src/windowsWatchdog')

function setup() {
  const code = 'fixture.' + 'Z'.repeat(43)
  const auth = { login: 'first', token: 'private' }
  const store = new Map()
  const servers = []
  const net = {
    createServer() {
      const server = new EventEmitter()
      server.listen = jest.fn((name, ready) => { server.name = name; ready() })
      server.close = jest.fn()
      servers.push(server)
      return server
    },
  }
  let counter = 0
  const random = bytes => (++counter).toString(16).padStart(bytes * 2, '0')
  const spawn = jest.fn(() => ({ on: jest.fn(), unref: jest.fn() }))
  const response = { ok: true, json: async () => ({ required: true, desktop: true, code }) }
  const fetch = jest.fn(async () => response)
  const create = () => createWindowsWatchdog({
    resources: 'resources', spawn, fetch, store, net, random, comspec: 'cmd.exe', session: () => auth, changed: jest.fn(),
  })
  const command = () => spawn.mock.calls.at(-1)[1][3]
  const join = (hello = /--hello (\w+)/.exec(command())[1], server = servers.at(-1)) => {
    const socket = Object.assign(new EventEmitter(), {
      destroyed: false, setEncoding: jest.fn(), write: jest.fn(),
      end: jest.fn(() => socket.emit('close')), destroy: jest.fn(() => { socket.destroyed = true }),
    })
    server.emit('connection', socket)
    socket.emit('data', 'HELLO ' + hello + '\n')
    return socket
  }
  return { create, watchdog: create(), auth, code, fetch, response, spawn, servers, command, join, store }
}

test('the helper starts outside Talio and gets the one-use ticket only over its private pipe', async () => {
  const { watchdog, fetch, spawn, servers, command, join, code, create } = setup()
  await watchdog.connect()
  expect(fetch).not.toHaveBeenCalled()
  await Promise.all([watchdog.connect(true), watchdog.connect()])
  expect(fetch).toHaveBeenCalledWith('https://app.talio.in/api/attendance/watchdog',
    expect.objectContaining({ redirect: 'error', body: '{"action":"pair"}' }))
  expect(spawn).toHaveBeenCalledTimes(1)
  // cmd's start launches it and exits: no parent process, no kill-on-close job.
  expect(spawn.mock.calls[0][0]).toBe('cmd.exe')
  expect(spawn.mock.calls[0][2]).toEqual(expect.objectContaining({ detached: true, stdio: 'ignore', windowsVerbatimArguments: true }))
  expect(command()).toMatch(/^"start "" "resources[\\/]Talio Watchdog\.exe" --pipe talio-watchdog-[0-9a-f]{24} --hello [0-9a-f]{48}"$/)
  expect(command()).not.toContain(code)
  expect(servers[0].name).toMatch(/^\\\\\.\\pipe\\talio-watchdog-[0-9a-f]{24}$/)
  const socket = join()
  expect(socket.write).toHaveBeenCalledWith(code + '\n')
  expect(servers[0].close).toHaveBeenCalled()
  expect(watchdog.status()).toBe('connecting')
  socket.emit('data', 'REA')
  socket.emit('data', 'DY\n')
  expect(watchdog.status()).toBe('running')
  watchdog.stop()
  expect(socket.end).toHaveBeenCalledWith('STOP\n')
  await create().connect()
  expect(spawn).toHaveBeenCalledTimes(2)
})

test('only the launched helper can join the pipe', async () => {
  const { watchdog, join, code } = setup()
  await watchdog.connect(true)
  const intruder = join('f'.repeat(48))
  expect(intruder.destroy).toHaveBeenCalled()
  expect(intruder.write).not.toHaveBeenCalled()
  const helper = join()
  expect(helper.write).toHaveBeenCalledWith(code + '\n')
  const second = join()
  expect(second.destroy).toHaveBeenCalled()
  expect(second.write).not.toHaveBeenCalled()
  watchdog.stop()
})

test('a closed or killed helper is relaunched; only stop, account switch and revocation end it', async () => {
  jest.useFakeTimers()
  try {
    const { watchdog, auth, spawn, fetch, create, join } = setup()
    await watchdog.connect(true)
    let socket = join()
    socket.emit('data', 'READY\n')
    socket.emit('close')
    expect(watchdog.status()).toBe('connecting')
    await jest.advanceTimersByTimeAsync(999)
    expect(spawn).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(spawn).toHaveBeenCalledTimes(2)
    // Killed before it ever reported READY: relaunch after 3 seconds.
    join().emit('close')
    await jest.advanceTimersByTimeAsync(2999)
    expect(spawn).toHaveBeenCalledTimes(2)
    await jest.advanceTimersByTimeAsync(1)
    expect(spawn).toHaveBeenCalledTimes(3)
    // A failed pairing backs off for 15 seconds.
    socket = join()
    socket.emit('data', 'FAILED\n')
    socket.emit('close')
    await jest.advanceTimersByTimeAsync(14999)
    expect(spawn).toHaveBeenCalledTimes(3)
    await jest.advanceTimersByTimeAsync(1)
    expect(spawn).toHaveBeenCalledTimes(4)
    // A rejected ticket backs off the same way.
    socket = join()
    socket.emit('data', 'INVALID\n')
    socket.emit('close')
    await jest.advanceTimersByTimeAsync(14999)
    expect(spawn).toHaveBeenCalledTimes(4)
    await jest.advanceTimersByTimeAsync(1)
    expect(spawn).toHaveBeenCalledTimes(5)
    // A helper that never joins (blocked or missing) is retried after 15 + 15 seconds.
    await jest.advanceTimersByTimeAsync(15000)
    await jest.advanceTimersByTimeAsync(14999)
    expect(spawn).toHaveBeenCalledTimes(5)
    await jest.advanceTimersByTimeAsync(1)
    expect(spawn).toHaveBeenCalledTimes(6)
    // An offline retry keeps trying every 15 seconds instead of giving up.
    join().emit('close')
    fetch.mockRejectedValueOnce(new Error('offline'))
    await jest.advanceTimersByTimeAsync(3000)
    expect(spawn).toHaveBeenCalledTimes(6)
    await jest.advanceTimersByTimeAsync(15000)
    expect(spawn).toHaveBeenCalledTimes(7)
    // Quit, sign-out or revocation: stop() cancels any pending relaunch.
    join().emit('close')
    watchdog.stop(true)
    await jest.advanceTimersByTimeAsync(60000)
    auth.login = 'second'
    await watchdog.connect()
    auth.login = 'first'
    await create().connect()
    expect(spawn).toHaveBeenCalledTimes(7)
  } finally {
    jest.useRealTimers()
  }
})

test('a running helper marks the computer required until the server says otherwise', async () => {
  const { watchdog, response } = setup()
  expect(watchdog.required()).toBe(false)
  await watchdog.connect(true)
  expect(watchdog.required()).toBe(true)
  // Sign-out keeps the computer required, so a logged-out Talio still offers no Quit.
  watchdog.stop(true)
  expect(watchdog.required()).toBe(true)
  response.json = async () => ({ required: false })
  await watchdog.connect(true)
  expect(watchdog.required()).toBe(false)
  watchdog.stop()
})

test('exempt users are not polled after a declined pairing', async () => {
  jest.useFakeTimers()
  try {
    const { watchdog, fetch, response, spawn } = setup()
    response.json = async () => ({ required: false })
    await watchdog.connect(true)
    await jest.advanceTimersByTimeAsync(120000)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(spawn).not.toHaveBeenCalled()
    expect(watchdog.required()).toBe(false)
  } finally {
    jest.useRealTimers()
  }
})

test.each(['logout', 'account', 'offline', 'invalid', 'exempt'])('no worker on %s', async reason => {
  const { auth, watchdog, fetch, response, spawn } = setup()
  if (reason === 'offline') fetch.mockRejectedValueOnce(new Error('offline'))
  if (reason === 'invalid') response.json = async () => ({ desktop: true, required: true, code: 'bad\ncommand' })
  if (reason === 'exempt') response.json = async () => ({ required: false })
  const pending = watchdog.connect(true)
  if (reason === 'logout') watchdog.stop(true)
  if (reason === 'account') auth.login = 'second'
  await pending
  expect(spawn).not.toHaveBeenCalled()
})

test('the Watchdog waits for a running Talio update instead of reopening Talio mid-install', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../desktop-app/watchdog/TalioWatchdog.cs'), 'utf8')
  const guard = source.slice(source.indexOf('void Guard()'), source.indexOf('void Restore()'))
  expect(guard).toContain('Process.GetProcessesByName("TalioUpdate")')
  // The update wait comes after "seen" and before any reopen.
  expect(guard.indexOf('if (Updating()) { downSince = null; return; }')).toBeGreaterThan(guard.indexOf('if (!seen) return;'))
  expect(guard.indexOf('if (Updating())')).toBeLessThan(guard.indexOf('Process.Start('))
})
