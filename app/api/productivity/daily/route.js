import { readCompositeDay } from '@/lib/compositeDay'
import { captureDayFilters, validCaptureDay } from '@/lib/captureDay'
import { accountTimezone } from '@/lib/companyClock.server'
import { NextResponse } from 'next/server';
import { verifyTokenFromRequest } from '@/lib/auth';
import { getScreenshotStore, listScreenshotMaintenanceRecords } from '@/lib/platform/firestoreScreenshots.server';
import { canViewTenantScreenshots } from '@/lib/productivityPermissions';
import { formatClock, getTodayDateString } from '@/lib/timezone';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/productivity/daily?date=YYYY-MM-DD&userId=
 * Returns the day's screenshots (analyzed + pending) and the persisted
 * daily AI analysis (if any) for the requested user.
 */
export async function GET(request) {
  try {
    const auth = await verifyTokenFromRequest(request);
    if (!auth.success) {
      return NextResponse.json({ message: auth.message }, { status: 401 });
    }

    const { user, tenant } = auth;
    const store = await getScreenshotStore(tenant.databaseName);

    const viewerId = user._id || user.userId;
    const viewerRole = user.role;
    if (!viewerId) {
      return NextResponse.json({ success: false, error: 'User ID not found' }, { status: 400 });
    }

    const { searchParams } = new URL(request.url);
    const requestedDate = searchParams.get('date');
    const targetUserId = searchParams.get('userId') || viewerId.toString();

    if (requestedDate && !validCaptureDay(requestedDate)) {
      return NextResponse.json({ success: false, error: 'Invalid date format (expected YYYY-MM-DD)' }, { status: 400 });
    }

    if (targetUserId.toString() !== viewerId.toString() && !/^[a-f\d]{24}$/i.test(String(targetUserId))) {
      return NextResponse.json({ success: false, error: 'Invalid user ID' }, { status: 400 });
    }

    if (targetUserId.toString() !== viewerId.toString()) {
      const exists = await store.get('users', String(targetUserId));
      if (!exists) {
        return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 });
      }
    }

    const canView = await canViewTenantScreenshots(viewerId, targetUserId, viewerRole, tenant.databaseName);
    if (!canView) {
      return NextResponse.json({ success: false, error: 'Access denied' }, { status: 403 });
    }

    const targetUser = await store.get('users', String(targetUserId));
    const timezone = await accountTimezone(store, targetUser);
    const date = requestedDate || getTodayDateString(timezone);
    const scope = [{ field: 'user', operator: '==', value: String(targetUserId) }, { field: 'dateString', operator: '==', value: date }];
    const screenshots = (await listScreenshotMaintenanceRecords(store, 'screenshots', [scope[0], ...captureDayFilters(date, timezone)])).sort((a, b) => new Date(a.capturedAt) - new Date(b.capturedAt));

    const formatted = screenshots.map((s) => ({
      id: s._id.toString(),
      capturedAt: s.capturedAt,
      formattedTime: formatClock(s.capturedAt, timezone),
      activity: s.activity || null,
      analyzed: !!s.analyzed,
      analyzedAt: s.analyzedAt || null,
      mimeType: s.metadata?.mimeType || 'image/webp',
      imageUrl: `/api/activity/screenshot?id=${s._id}`,
    }));

    const pendingCount = formatted.filter((s) => !s.analyzed).length;
    const livingAnalyzedCount = formatted.length - pendingCount;

    // Analyzed screenshots are folded into the per-day composite and the
    // originals are deleted, so they no longer appear in `formatted`. Pull
    // the persisted tile count from the composite so the stats card stays
    // accurate across days.
    const archive = await readCompositeDay(store, targetUserId, date, timezone);
    const compositeTileCount = archive.count;
    const analyzedCount = livingAnalyzedCount + compositeTileCount;

    let analysisDoc = null;
    try {
      if (archive.analysisDay) {
        const filters = [scope[0], { ...scope[1], value: archive.analysisDay }];
        analysisDoc = (await store.list('screenshotanalyses', { filters, limit: 1 })).records[0] || null;
      }
    } catch (err) {
      console.warn('[Productivity/Daily] Failed to load analysis doc:', err.message);
    }


    return NextResponse.json({
      success: true,
      date,
      timezone,
      user: targetUser
        ? { id: targetUser._id.toString(), name: targetUser.name, email: targetUser.email }
        : null,
      stats: {
        total: formatted.length + compositeTileCount,
        analyzed: analyzedCount,
        pending: pendingCount,
        compositeTiles: compositeTileCount,
      },
      screenshots: formatted,
      archiveAdjusted: archive.changed,
      archiveSplit: !archive.analysisDay,
      firstArchivedCapture: archive.first,
      lastArchivedCapture: archive.last,
      analysis: analysisDoc
        ? {
            id: analysisDoc._id.toString(),
            updatedAt: analysisDoc.updatedAt || analysisDoc.lastAnalyzedAt || null,
            lastAnalyzedAt: analysisDoc.lastAnalyzedAt || null,
            analyzedScreenshotIds: (analysisDoc.analyzedScreenshotIds || []).map((id) => id.toString()),
            aiAnalysis: analysisDoc.aiAnalysis || null,
          }
        : null,
    });
  } catch (error) {
    console.error('[Productivity/Daily] Error:', error);
    return NextResponse.json({ success: false, error: 'Failed to load daily productivity' }, { status: 500 });
  }
}
