import { NextResponse } from 'next/server'
import { getAuthAndDatabase } from '@/lib/auth'
import { eligibleCaptureAsset, getProductivitySettings, saveProductivitySettings } from '@/lib/productivitySettings.server'

export const dynamic = 'force-dynamic'
async function handle(request, write) {
  try {
    const assetCode = !write && request.headers?.get('x-talio-asset-code')
    const auth = await getAuthAndDatabase(request, assetCode ? { queryFields: { assets: ['assetCodeNormalized'] } } : {})
    if (!auth.success) return NextResponse.json({ success: false, message: auth.message }, { status: auth.status || 401 })
    const input = write ? await request.json() : null
    const data = write
      ? await saveProductivitySettings(auth.database, auth.user, input?.screenshotsEnabled, input?.allowClockedOutScreenshots)
      : await getProductivitySettings(auth.database)
    if (assetCode) data.assetCaptureAllowed = Boolean(await eligibleCaptureAsset(auth.database, auth.user, data, assetCode))
    return NextResponse.json({ success: true, data }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof SyntaxError ? 'Invalid JSON request' : error.status ? error.message : 'Unable to load or save productivity settings' }, { status: error instanceof SyntaxError ? 400 : error.status || 500 })
  }
}
export const GET = request => handle(request, false)
export const PUT = request => handle(request, true)
