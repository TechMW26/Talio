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

test('explicit stop, account switch and revocation prevent automatic relaunch', async () => {
  const { watchdog, auth, child, spawn, create } = setup()
  await watchdog.connect(true)
  child.emit('close', 0)
  expect(watchdog.status()).toBe('stopped')
  await watchdog.connect()
  auth.login = 'second'
  await watchdog.connect()
  watchdog.stop(true)
  auth.login = 'first'
  await create().connect()
  expect(spawn).toHaveBeenCalledTimes(1)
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
