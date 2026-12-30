import { NextResponse } from 'next/server'
import {
  fetchLatestGitHubRelease, getCanonicalPlatform, selectReleaseAssetForPlatform,
} from '@/lib/platform/releaseCatalog.server'

export async function GET(request, { params }) {
  const { platform } = await params
  const canonical = getCanonicalPlatform(platform)
  if (!canonical) {
    return NextResponse.json(
      { error: 'Invalid platform. Use: mac-arm64, mac-intel, mac, windows, win, or linux' },
      { status: 400 }
    )
  }

  try {
    const release = await fetchLatestGitHubRelease({ channel: canonical === 'windows' ? 'windows' : 'all' })
    const asset = selectReleaseAssetForPlatform(release, canonical)
    if (!asset) {
      return NextResponse.json(
        { error: `No ${platform} build found in latest release (${release.tag_name})` },
        { status: 404 }
      )
    }
    return NextResponse.redirect(asset.browser_download_url, 302)
  } catch {
    return NextResponse.redirect('https://github.com/TechMW26/Talio/releases/latest', 302)
  }
}
