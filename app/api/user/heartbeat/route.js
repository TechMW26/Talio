import { NextResponse } from 'next/server'
import { createHash } from 'node:crypto'
import { getAuthAndDatabase } from '@/lib/auth'
import { isMobileDevice } from '@/lib/platform/mobileDevice'
import { updateClients } from '@/lib/services/liveDevices.server'
const options = { queryFields: { userpresences: ['userId'] }, constraints: { userpresences: [{ fields: ['userId'] }] } }
async function handle(request, remove) {
  try {
    const auth = await getAuthAndDatabase(request, options)
    if (!auth.success) return NextResponse.json({ ok: false }, { status: auth.status || 401 })
    const userId = String(auth.user._id || auth.user.userId), database = auth.database
    const existing = (await database.list('userpresences', { filters: [{ field: 'userId', operator: '==', value: userId }], limit: 2 })).records
    if (existing.length > 1) throw new Error('Ambiguous presence record')
    const id = existing[0]?._id || createHash('sha256').update(userId).digest('hex').slice(0, 24)
    const body = (await request.json().catch(() => null)) || {}
    await database.transaction(async tx => {
      const current = await tx.get('userpresences', id)
      if (current && String(current.userId) !== userId) throw new Error('Presence identity mismatch')
      const employeeId = String(auth.user.employeeId?._id || auth.user.employeeId || '') || null
      const now = new Date()
      const agent = request.headers.get('user-agent') || ''
      const clients = updateClients(current?.employeeId === employeeId ? current : null, body, agent, now, remove)
      if (remove) {
        if (current && clients.length) {
          const lastMobileHeartbeat = clients.filter(d => d.type === 'mobile').at(-1)?.lastSeen || null
          await tx.replace('userpresences', { ...current, clients, lastMobileHeartbeat, lastHeartbeat: clients.at(-1).lastSeen })
        }
        else if (current) await tx.delete('userpresences', id)
        return
      }
      const mobile = isMobileDevice(agent) && body?.visible !== false
      const record = { ...current, _id: id, userId, employeeId,
        clients, lastMobileHeartbeat: mobile ? now : (current?.employeeId === employeeId ? current?.lastMobileHeartbeat ?? null : null),
        lastHeartbeat: now, updatedAt: now, currentPage: typeof body.currentPage === 'string' ? body.currentPage.slice(0, 1000) : null,
        userAgent: agent.slice(0, 1000),
      }
      if (current) await tx.replace('userpresences', record)
      else await tx.create('userpresences', { ...record, createdAt: new Date() })
    })
    return NextResponse.json({ ok: true })
  } catch (error) { return NextResponse.json({ ok: false }, { status: 500 }) }
}
export const POST = request => handle(request, false)
export const DELETE = request => handle(request, true)
