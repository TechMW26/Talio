import { readCompositeDay, sourceImageUrl } from '@/lib/compositeDay'
import { validCaptureDay } from '@/lib/captureDay'
import { accountTimezone } from '@/lib/companyClock.server'
/**
 * GET /api/productivity/composite?userId=&date=YYYY-MM-DD
 *
 * Returns the per-(user,day) screenshot composite metadata: tile rectangles,
 * grid geometry, and a URL to fetch the stitched image bytes.
 */
import { NextResponse } from 'next/server';
import { verifyTokenFromRequest } from '@/lib/auth';
import { canViewTenantScreenshots } from '@/lib/productivityPermissions';
import { getScreenshotStore } from '@/lib/platform/firestoreScreenshots.server';
import { getTodayDateString } from '@/lib/timezone';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request) {
  try {
    const auth = await verifyTokenFromRequest(request);
    if (!auth.success) {
      return NextResponse.json({ message: auth.message }, { status: 401 });
    }

    const { user } = auth;
    const store = await getScreenshotStore(auth.tenant.databaseName);

    const viewerId = user._id || user.userId;
    const viewerRole = user.role;

    const { searchParams } = new URL(request.url);
    const requestedDate = searchParams.get('date');
    const targetUserId = (searchParams.get('userId') || viewerId).toString();

    if (requestedDate && !validCaptureDay(requestedDate)) {
      return NextResponse.json({ success: false, error: 'Invalid date' }, { status: 400 });
    }
    if (!/^[a-f0-9]{24}$/i.test(targetUserId)) {
      return NextResponse.json({ success: false, error: 'Invalid userId' }, { status: 400 });
    }

    const canView = await canViewTenantScreenshots(viewerId, targetUserId, viewerRole, auth.tenant.databaseName);
    if (!canView) {
      return NextResponse.json({ success: false, error: 'Access denied' }, { status: 403 });
    }

    const timezone = await accountTimezone(store, await store.get('users', targetUserId));
    const date = requestedDate || getTodayDateString(timezone);
    const archive = await readCompositeDay(store, targetUserId, date, timezone)
    const sources = [...new Set(archive.entries.map(entry => entry.source))]
    if (!sources.length) return NextResponse.json({ success: true, composite: null })
    const first = sources[0]
    const columns = first.columns || 4
    return NextResponse.json({
      success: true,
      composite: {
        timezone, dateString: date, userId: targetUserId,
        id: first._id, columns, rows: Math.ceil(archive.entries.length / columns),
        width: first.width, height: first.height, tileWidth: first.tileWidth, tileHeight: first.tileHeight,
        gap: first.gap || 0, tileCount: archive.entries.length,
        byteSize: sources.reduce((sum, source) => sum + (source.byteSize || 0), 0),
        lastStitchedAt: first.lastStitchedAt || first.updatedAt,
        imageUrl: archive.changed ? null : sourceImageUrl(first),
        sources: sources.map(source => ({
          width: source.width, height: source.height, imageUrl: sourceImageUrl(source),
        })),
        tiles: archive.entries.map(({ source, tile, time }, index) => ({
          index, source: sources.indexOf(source),
          x: tile.x, y: tile.y, width: tile.width, height: tile.height,
          capturedAt: time === null ? null : tile.capturedAt,
          activity: tile.activity || null, productivity: tile.productivity || null,
          applicationVisible: tile.applicationVisible || null, websiteVisible: tile.websiteVisible || null,
        })),
      },
    })
  } catch (err) {
    console.error('[Productivity/Composite] Error:', err);
    return NextResponse.json({ success: false, error: 'Failed to load composite' }, { status: 500 });
  }
}
