import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import admin from 'firebase-admin'
import { sendNotificationToUser } from '@/lib/firebaseNotification'

jest.mock('firebase-admin', () => {
  const messaging = { sendEachForMulticast: jest.fn().mockResolvedValue({ successCount: 2, failureCount: 0 }) }
  return { apps: [{ name: 'talio-fcm' }], messaging: () => messaging }
})

test('registered devices receive a single push per unique token', async () => {
  await sendNotificationToUser({ fcmTokens: ['one', 'two', 'one'].map(token => ({ token })) },
    { title: 'Meeting invitation', body: 'Planning' }, { eventType: 'meeting-invite', meetingId: 'm1' })
  expect(admin.messaging().sendEachForMulticast).toHaveBeenCalledWith(expect.objectContaining({ tokens: ['one', 'two'] }))
})

test('the service worker owns meeting pushes once and does not intercept unrelated events', async () => {
  const listeners = {}
  const showNotification = jest.fn()
  const self = { addEventListener: (type, listener) => { listeners[type] = listener }, registration: { showNotification } }
  vm.runInNewContext(fs.readFileSync(path.join(process.cwd(), 'public/firebase-messaging-sw.js'), 'utf8'),
    { self, importScripts: jest.fn(), console })
  const stopImmediatePropagation = jest.fn()
  const push = async data => {
    let pending
    listeners.push({ data: { json: () => ({ notification: { title: 'Test' }, data }) },
      stopImmediatePropagation, waitUntil: promise => { pending = promise } })
    await pending
  }
  await push({ eventType: 'meeting-invite', meetingId: 'm1' })
  expect(stopImmediatePropagation).toHaveBeenCalledTimes(1)
  expect(showNotification).toHaveBeenCalledTimes(1)
  expect(showNotification).toHaveBeenCalledWith('Test', expect.objectContaining({ tag: 'meeting-invite-m1', renotify: false }))
  await push({ type: 'chat' })
  expect(stopImmediatePropagation).toHaveBeenCalledTimes(1)
})
