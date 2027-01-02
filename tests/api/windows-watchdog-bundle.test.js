/** @jest-environment node */
const { EventEmitter } = require('node:events')
const { createWindowsWatchdog } = require('../../desktop-app/src/windowsWatchdog')

function setup() {
  const code = 'fixture.' + 'Z'.repeat(43)
  const auth = { login: 'first', token: 'private' }
  const store = new Map()
  const child = new EventEmitter()
  child.stdin = Object.assign(new EventEmitter(), { writable: true, write: jest.fn(), end: jest.fn() })
  child.stdout = new EventEmitter()
  const spawn = jest.fn(() => child)
  const response = { ok: true, json: async () => ({ required: true, desktop: true, code }) }
  const fetch = jest.fn(async () => response)
  const create = () => createWindowsWatchdog({
    resources: 'resources', spawn, fetch, store, session: () => auth, changed: jest.fn(),
  })
  return { create, watchdog: create(), auth, code, child, fetch, response, spawn }
}

test('native approval launches the bundled helper once and passes only a one-use ticket on the pipe', async () => {
  const { watchdog, fetch, spawn, child, code, create } = setup()
  await watchdog.connect()
  expect(fetch).not.toHaveBeenCalled()
  await Promise.all([watchdog.connect(true), watchdog.connect()])
  expect(fetch).toHaveBeenCalledWith('https://app.talio.in/api/attendance/watchdog',
    expect.objectContaining({ redirect: 'error', body: '{"action":"pair"}' }))
  expect(spawn).toHaveBeenCalledTimes(1)
  expect(spawn).toHaveBeenCalledWith(expect.stringMatching(/resources[\\/]Talio Watchdog.exe$/), [],
    { stdio: ['pipe', 'pipe', 'ignore'] })
  expect(child.stdin.write).toHaveBeenCalledWith(code + '\n')
  expect(watchdog.status()).toBe('connecting')
  child.stdout.emit('data', 'REA')
  child.stdout.emit('data', 'DY\r\n')
  expect(watchdog.status()).toBe('running')
  watchdog.stop()
  expect(child.stdin.end).toHaveBeenCalledWith('STOP\n')
  await create().connect()
  expect(spawn).toHaveBeenCalledTimes(2)
})

test('a closed or killed helper is relaunched; only stop, account switch and revocation end it', async () => {
  jest.useFakeTimers()
  try {
    const { watchdog, auth, child, spawn, fetch, create } = setup()
    await watchdog.connect(true)
    child.stdout.emit('data', 'READY\n')
    child.emit('close', 1)
    expect(watchdog.status()).toBe('connecting')
    await jest.advanceTimersByTimeAsync(999)
    expect(spawn).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(spawn).toHaveBeenCalledTimes(2)
    // Killed before it ever reported READY: relaunch after 3 seconds.
    child.emit('close', 0)
    await jest.advanceTimersByTimeAsync(2999)
    expect(spawn).toHaveBeenCalledTimes(2)
    await jest.advanceTimersByTimeAsync(1)
    expect(spawn).toHaveBeenCalledTimes(3)
    // A failed pairing backs off for 15 seconds.
    child.emit('close', 2)
    await jest.advanceTimersByTimeAsync(14999)
    expect(spawn).toHaveBeenCalledTimes(3)
    await jest.advanceTimersByTimeAsync(1)
    expect(spawn).toHaveBeenCalledTimes(4)
    // An offline retry keeps trying every 15 seconds instead of giving up.
    child.emit('close', 1)
    fetch.mockRejectedValueOnce(new Error('offline'))
    await jest.advanceTimersByTimeAsync(3000)
    expect(spawn).toHaveBeenCalledTimes(4)
    await jest.advanceTimersByTimeAsync(15000)
    expect(spawn).toHaveBeenCalledTimes(5)
    // Quit, sign-out or revocation: stop() cancels any pending relaunch.
    child.emit('close', 1)
    watchdog.stop(true)
    await jest.advanceTimersByTimeAsync(60000)
    auth.login = 'second'
    await watchdog.connect()
    auth.login = 'first'
    await create().connect()
    expect(spawn).toHaveBeenCalledTimes(5)
  } finally {
    jest.useRealTimers()
  }
})

test('a running helper marks the computer required until the server says otherwise', async () => {
  jest.useFakeTimers()
  try {
    const { watchdog, child, response } = setup()
    expect(watchdog.required()).toBe(false)
    await watchdog.connect(true)
    expect(watchdog.required()).toBe(true)
    // Sign-out keeps the computer required, so a logged-out Talio still offers no Quit.
    watchdog.stop(true)
    expect(watchdog.required()).toBe(true)
    response.json = async () => ({ required: false })
    await watchdog.connect(true)
    expect(watchdog.required()).toBe(false)
    child.emit('close', 1)
  } finally {
    jest.useRealTimers()
  }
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
