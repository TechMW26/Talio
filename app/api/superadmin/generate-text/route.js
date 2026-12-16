import { NextResponse } from 'next/server'
import { verifySuperAdmin } from '@/lib/superadminAuth'
import { writeMiraField } from '@/lib/miraFieldWriting.server'

export async function POST(request) {
  const auth = await verifySuperAdmin(request)
  if (!auth.success) return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 })
  const body = await request.json().catch(() => null)
  if (body?.type !== 'field') return NextResponse.json({ success: false, message: 'Expected a writing field.' }, { status: 400 })
  return writeMiraField(body.context)
}
