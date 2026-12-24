import { randomInt } from 'node:crypto'
import { NextResponse } from 'next/server'
import { getTenantBySlug, checkServiceStatus } from '@/lib/tenantContext'
import { getAttendanceStore } from '@/lib/platform/firestoreAttendance.server'
import { checkTenantFeatureAccess } from '@/lib/companyFeatures.server'
import { rateLimit } from '@/lib/security/rateLimiter'
import { HOLD } from './vision'
import { clockTimezone } from './workplaces.server'
import { hash, nonce, profiles, verifyAtWrite } from './profiles.server'
import { failure, readScan, identify } from './recognition.server'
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

export async function kiosk(request, punch) {
  const body = await readBody(request)
  const { slug, action, type, frames, latitude, longitude, accuracy } = body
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
    const timezone = await clockTimezone(db)
    await db.transaction(async tx => {
      const config = await tx.get('faceclock', 'config')
      if (!config?.enabled || config.expires <= Date.now() || config.codeHash !== hash(body.code)) throw denied()
      await tx.replace('faceclock', { ...config, codeHash: null, expires: 0 })
      await tx.create('faceclock', { _id: hash(token), epoch: config.epoch, expires: Date.now() + lifetime * 1000 })
    })
    const response = reply({ company: org.name, timezone })
    response.cookies.set(cookie, token, { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/api/attendance', maxAge: lifetime })
    return response
  }
  const config = await db.get('faceclock', 'config')
  const id = hash(secret)
  const validate = device => {
    if (!config?.enabled || !device || device.epoch !== config.epoch || device.expires <= Date.now()) throw denied()
  }
  const device = await db.get('faceclock', id)
  validate(device)
  if (action === 'status') return reply({ company: org.name, timezone: await clockTimezone(db) })
  if (action === 'begin' && ['clock-in','clock-out','auto'].includes(type) && /^[a-f0-9]{64}$/.test(body.digest)) {
    const challenge = { id: nonce(), start: Date.now(), type, digest: body.digest, turn: randomInt(2) ? 1 : -1 }
    await db.mutate('faceclock', id, current => ({ ...current, challenge }))
    return reply({ id: challenge.id, turn: challenge.turn })
  }
  if (action !== 'finish' || !Array.isArray(frames) || typeof frames[0] !== 'string') throw retry()
  if (![latitude, longitude, accuracy].every(Number.isFinite) || Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180 || accuracy <= 0) throw failure('Enable precise location and retry.', 400)
  const challenge = await db.transaction(async tx => {
    const current = await tx.get('faceclock', id)
    validate(current)
    const c = current.challenge
    if (!c || c.id !== body.id || c.digest !== hash(frames[0]) ||
        Date.now() - c.start < HOLD || Date.now() - c.start > 15000) throw retry()
    await tx.replace('faceclock', { ...current, challenge: null })
    return c
  })
  const samples = await readScan(frames, challenge.turn)
  const { winner, confident } = identify(samples, await profiles(db, tenant.databaseName))
  const verify = verifyAtWrite({ winner, confident, samples, device, databaseName: tenant.databaseName })
  const user = { _id: winner.userId, userId: winner.userId, employeeId: winner._id }
  const result = await punch(request, { success: true, user, tenant, database: db, verify, scanStart: challenge.start }, {
    employeeId: winner._id, type: challenge.type, latitude, longitude, accuracy, locationSource: 'gps',
  })
  const { data, success, message, clock, reason, geofence } = await result.json()
  if (!result.ok || !success) {
    if (reason === 'company_assignment') throw failure('Ask an admin to check your company assignment.', 409)
    if (reason === 'non_working_day') throw failure('Today is not a working day for your company.', 403)
    if (geofence?.code === 'OUTSIDE_GEOFENCE') throw failure('You are outside your permitted work locations.', 403)
    if (geofence?.code === 'NO_ELIGIBLE_GEOFENCE') throw failure('Ask an admin to assign a work location.', 422)
    if (geofence?.code === 'LOCATION_ACCURACY_LOW') throw failure('Enable precise GPS or move closer to a window.', 422)
    const safe = ['Already clocked in today', 'Already clocked out today', 'Please clock in first']
    throw failure(safe.includes(message) ? message : 'Attendance not confirmed. Check your location and schedule or use the app.', result.ok ? 409 : result.status)
  }
  return reply({ type: data.checkOut ? 'clock-out' : 'clock-in', checkIn: data.checkIn, checkOut: data.checkOut || null,
    clock,
    position: { latitude, longitude, accuracy } })
}
