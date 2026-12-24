import { NextResponse } from 'next/server'
import { getAuthAndDatabase } from '@/lib/auth'
import { readAdminPage } from '@/lib/platform/firestoreSuperadmin.server'
import { readFirestoreReferences } from '@/lib/platform/firestoreQueries.server'
import { faceDataStatus } from '@/lib/faceClock/status.server'
export const dynamic = 'force-dynamic'
export async function GET(request) {
  try {
    const auth = await getAuthAndDatabase(request, { queryFields: { users: ['createdAt'] } })
    if (!auth.success) return NextResponse.json({ message: auth.message }, { status: auth.status || 401 })
    if (auth.user.role !== 'admin') return NextResponse.json({ message: 'Access denied. Admin only.' }, { status: 403 })
    const query = new URL(request.url).searchParams
    const limit = Math.min(1000, Math.max(1, Number(query.get('limit')) || 1000))
    const page = await readAdminPage(auth.database, 'users', { orderBy: [{ field: 'createdAt', direction: 'desc' }], cursor: query.get('cursor'), limit })
    const ids = page.records.map(user => user.employeeId?._id || user.employeeId)
    const [employees, profiles] = await Promise.all(['employees', 'faceprofiles'].map(collection =>
      readFirestoreReferences(auth.database, collection, ids)))
    const data = page.records.map((user, index) => {
      const id = String(ids[index] || '')
      const employee = employees.get(id)
      return { _id: user._id, email: user.email, role: user.role, roleId: user.roleId, isActive: user.isActive, forcePasswordChange: user.forcePasswordChange, lastLogin: user.lastLogin, createdAt: user.createdAt, updatedAt: user.updatedAt,
        faceDataStatus: faceDataStatus(user, profiles.get(id)),
        employeeId: employee ? { _id: employee._id, firstName: employee.firstName, lastName: employee.lastName, employeeCode: employee.employeeCode } : null }
    })
    return NextResponse.json({ success: true, data, nextCursor: page.nextCursor }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) { return NextResponse.json({ message: 'Internal server error' }, { status: 500 }) }
}
