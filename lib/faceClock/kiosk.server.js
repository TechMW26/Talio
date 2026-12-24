import { encryptSecret, decryptSecret } from '@/lib/secretEncryption'
import { NextResponse } from 'next/server'
import { getTenantBySlug, checkServiceStatus } from '@/lib/tenantContext'
import { getAttendanceStore } from '@/lib/platform/firestoreAttendance.server'
import { checkTenantFeatureAccess } from '@/lib/companyFeatures.server'
import { rateLimit } from '@/lib/security/rateLimiter'
import { HOLD } from './vision'
import { clockSchedule } from './workplaces.server'
import { calculateDistanceMeters, listActiveGeofenceLocations } from '@/lib/geofencing'
import { hash, nonce, profiles, verifyAtWrite } from './profiles.server'
import { failure, readScan, identify, prepareRecognition } from './recognition.server'
import { clockDirectory } from './directory.server'

const headers = { 'Cache-Control': 'private, no-store' }
export const reply = (data, status = 200) => NextResponse.json(data, { headers, status })
export const rejected = error => reply({ message: error.publicMessage || 'Face clock unavailable. Use regular attendance.' }, error.publicMessage ? error.status : 503)
export async function readBody(request) {
  if (!request.headers.get('content-type')?.startsWith('application/json') ||
      (request.headers.get('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin')) throw failure('Invalid request.', 403)
  if (Number(request.headers.get('content-length')) > 1100000) throw failure('Scan too large.', 413)
  const text = await request.text()
  if (text.length > 1100000) throw failure('Scan too large.', 413)
  try { return JSON.parse(text) } catch { throw failure('Invalid request.', 400) }
}

const denied = () => failure('Ask an admin to pair this device.', 401)
const retry = () => failure('Scan expired. Please step back and retry.', 409)
const lifetime = 30 * 86400

function coordinates({ latitude, longitude, accuracy }) {
  if (![latitude, longitude, accuracy].every(Number.isFinite) || Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180 || accuracy <= 0) throw failure('Enable precise location and retry.', 400)
  return { latitude, longitude, accuracy }
}

export async function kiosk(request, punch) {
  const body = await readBody(request)
  const { slug, action, type, frames } = body
  if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,99}$/.test(slug)) throw denied()
  const cookie = 'talio_clock_' + slug
  const secret = request.cookies?.get(cookie)?.value
  const ip = request.headers.get('x-real-ip') || request.headers.get('x-forwarded-for')?.split(',')[0] || 'unknown'
  const key = action === 'pair' ? ip : secret || ip
  if (!(await rateLimit('FACE_NETWORK', hash(ip))).allowed) throw failure('Too many attempts. Please wait a minute.', 429)
  if (action === 'directory' && slug === 'directory') return reply({ organisations: await clockDirectory() })
  if (!(await rateLimit(action === 'pair' ? 'FACE_PAIR' : 'FACE_SCAN', hash(slug + ':' + key))).allowed) throw failure('Too many attempts. Please wait a minute.', 429)
  if (action !== 'pair' && !secret) throw denied()
  const org = await getTenantBySlug(slug)
  if (!org || !(await checkServiceStatus(org.databaseName)).active) throw denied()
  const tenant = { databaseName: org.databaseName, companySlug: org.slug, companyName: org.name }
  if (!(await checkTenantFeatureAccess({ success: true, tenant }, { allOf: ['gpsAttendance', 'attendanceMachines'] })).success) throw denied()
  const db = await getAttendanceStore(tenant.databaseName)
  if (action === 'pair') {
    if (!/^[0-9A-F]{16}$/.test(body.code || '')) throw denied()
    const token = nonce()
    const schedule = await clockSchedule(db)
    await db.transaction(async tx => {
      const config = await tx.get('faceclock', 'config')
      if (!config?.enabled || config.expires <= Date.now() || config.codeHash !== hash(body.code)) throw denied()
      await tx.replace('faceclock', { ...config, codeHash: null, expires: 0 })
      await tx.create('faceclock', { _id: hash(token), epoch: config.epoch, expires: Date.now() + lifetime * 1000 })
    })
    const response = reply({ company: org.name, ...schedule })
    response.cookies.set(cookie, token, { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/api/attendance', maxAge: lifetime })
    return response
  }
  const id = hash(secret)
  const [config, device] = await Promise.all([db.get('faceclock', 'config'), db.get('faceclock', id)])
  const validate = device => {
    if (!config?.enabled || !device || device.epoch !== config.epoch || device.expires <= Date.now()) throw denied()
  }
  validate(device)
  if (action === 'status') return reply({ company: org.name, ...await clockSchedule(db) })
  if (action === 'locate') {
    // Resolve the stationary tablet against site centres once, not for each face.
    const fix = coordinates(body)
    const distances = {}
    for (const { center } of await listActiveGeofenceLocations(db)) {
      if (!center) continue
      const distance = calculateDistanceMeters(fix.latitude, fix.longitude, center.latitude, center.longitude)
      if (Number.isFinite(distance)) distances[[center.latitude, center.longitude]] = distance
    }
    const station = nonce()
    const snapshot = encryptSecret(JSON.stringify({ station, ...fix, distances, capturedAt: Date.now() }))
    await db.mutate('faceclock', id, current => {
      validate(current)
      return { ...current, snapshot }
    })
    return reply({ station })
  }
  if (action === 'receipt') {
    // Only the paired device with the exact nonce can check its most recent scan.
    const saved = device.receipt
    if (!saved || saved.id !== body.id || !(saved.until > Date.now())) return reply({ receipt: null })
    const { type, checkIn, checkOut } = saved
    return reply({ receipt: { type, checkIn, checkOut } })
  }
  if (action === 'begin' && ['clock-in','clock-out','auto'].includes(type) && /^[a-f0-9]{64}$/.test(body.digest)) {
    const challenge = { id: nonce(), start: Date.now(), type, digest: body.digest }
    prepareRecognition().catch(() => {}) // Optional warm-up; finish retries failed loads.
    await db.mutate('faceclock', id, current => ({ ...current, challenge, lastScan: null, receipt: null }))
    return reply({ id: challenge.id })
  }
  const context = { db, device, tenant, request, punch }
  if (action === 'confirm' || action === 'cancel') {
    if (typeof body.token !== 'string' || body.token.length > 4096) throw retry()
    const pending = JSON.parse(decryptSecret(body.token) || 'null')
    if (!pending?.scanId || pending.deviceId !== id || pending.databaseName !== tenant.databaseName ||
        !(pending.expires > Date.now())) throw retry()
    await db.transaction(async tx => {
      const current = await tx.get('faceclock', id)
      validate(current)
      if (current.lastScan !== pending.scanId) throw retry()
      await tx.replace('faceclock', { ...current, lastScan: action === 'confirm' ? 'confirm:' + pending.scanId : null })
    })
    if (action === 'cancel') return reply({ cancelled: true })
    return recordScan(context, pending, { type: 'clock-out' })
  }
  if (action !== 'finish' || !Array.isArray(frames) || typeof frames[0] !== 'string') throw retry()
  // Older clients still submit a fresh fix. New clients never send GPS with faces.
  const fix = 'station' in body ? { station: body.station } : coordinates(body)
  const challenge = await db.transaction(async tx => {
    const current = await tx.get('faceclock', id)
    validate(current)
    const c = current.challenge
    if (!c || c.id !== body.id || c.digest !== hash(frames[0]) ||
        Date.now() - c.start < HOLD || Date.now() - c.start > 15000) throw retry()
    await tx.replace('faceclock', { ...current, challenge: null, lastScan: c.id })
    return c
  })
  const [samples, roster] = await Promise.all([readScan(frames, 'kiosk'), profiles(db, tenant.databaseName)])
  const { winner, confident } = identify(samples, roster)
  return recordScan(context, { winner, scanStart: challenge.start, scanId: challenge.id, ...fix },
    { type: challenge.type, confident, samples })
}

async function recordScan({ db, device, tenant, request, punch }, scan, { type, confident = false, samples }) {
  const { winner, scanStart, approval } = scan
  const snapshot = scan.station && device.snapshot ? JSON.parse(decryptSecret(device.snapshot)) : null
  if (scan.station && snapshot?.station !== scan.station) throw retry()
  const { latitude, longitude, accuracy } = snapshot || scan
  const verifyIdentity = verifyAtWrite({ winner, confident, samples, device, databaseName: tenant.databaseName })
  const verify = async (tx, employee, saved) => {
    const current = await tx.get('faceclock', device._id)
    if (current?.lastScan !== (approval ? 'confirm:' : '') + scan.scanId) throw retry()
    await verifyIdentity(tx, employee)
    // Commit the receipt with attendance, before post-punch work or the HTTP reply.
    // No employee identifier, location, images or approval token in this receipt.
    const receipt = {
      id: scan.scanId, until: Date.now() + 90000, type: saved.checkOut ? 'clock-out' : 'clock-in',
      checkIn: saved.checkIn, checkOut: saved.checkOut || null,
    }
    await tx.replace('faceclock', { ...current, lastScan: null, receipt })
  }
  const user = { _id: winner.userId, userId: winner.userId, employeeId: winner._id }
  const result = await punch(request, { success: true, user, tenant, database: db, verify, scanStart, approval, snapshot }, {
    employeeId: winner._id, type, latitude, longitude, accuracy, locationSource: 'gps',
  })
  const { data, success, message, clock, reason, geofence, preview } = await result.json()
  if (result.ok && preview && !approval) {
    // Validate the account again before displaying a name. Never learn from a preview.
    await db.transaction(async tx => {
      const current = await tx.get('faceclock', device._id)
      if (current?.lastScan !== scan.scanId) throw retry()
      await verifyAtWrite({ winner, confident: false, device, databaseName: tenant.databaseName })(tx, await tx.get('employees', winner._id))
    })
    // Keep only the one-use scan ID on the device record. No photos or vectors in the token.
    const { _id, userId, version } = winner
    const { stamp, ...details } = preview
    const token = encryptSecret(JSON.stringify({
      ...scan, winner: { _id, userId, version }, databaseName: tenant.databaseName, deviceId: device._id,
      expires: Date.now() + 30000, approval: { stamp, checkOut: details.checkOut },
    }))
    // Old kiosk clients treat every 2xx as a saved punch.
    return reply({ message: 'Early clock-out not recorded. Refresh this clock to confirm.', confirmation: { ...details, token } }, 409)
  }
  if (!result.ok || !success) {
    if (reason === 'company_assignment') throw failure('Ask an admin to check your company assignment.', 409)
    if (reason === 'non_working_day') throw failure('Today is not a working day for your company.', 403)
    if (geofence?.code === 'OUTSIDE_GEOFENCE') throw failure('You are outside your permitted work locations.', 403)
    if (geofence?.code === 'NO_ELIGIBLE_GEOFENCE') throw failure('Ask an admin to assign a work location.', 422)
    if (geofence?.code === 'LOCATION_ACCURACY_LOW') throw failure('Enable precise GPS or move closer to a window.', 422)
    if (geofence?.code === 'LOCATION_REQUIRED') throw failure('Station location unavailable. Enable GPS and reopen this clock.', 422)
    const safe = ['Already clocked in today', 'Already clocked out today', 'Please clock in first']
    throw failure(safe.includes(message) ? message : 'Attendance not confirmed. Check your location and schedule or use the app.', result.ok ? 409 : result.status)
  }
  return reply({ type: data.checkOut ? 'clock-out' : 'clock-in', checkIn: data.checkIn, checkOut: data.checkOut || null,
    clock,
    position: latitude == null ? null : { latitude, longitude, accuracy } })
}
