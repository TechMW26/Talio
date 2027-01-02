import { NextResponse } from 'next/server';
import { fetchLatestGitHubRelease } from '@/lib/platform/releaseCatalog.server';

// Minimum desktop app version required to use the platform.
// Bump this when a critical/breaking update is released.
const MIN_DESKTOP_VERSION = '4.2.0';

// Fallback if GitHub API is unreachable
const FALLBACK_LATEST_VERSION = '6.0.7';

const CACHE_TTL_MS = 60 * 1000;

// A Windows-only update must not leak into another platform's preflight.
const releases = new Map();

// Match the exact paths the shipped updater constructs, not just a release title.
// Rosetta reports the machine architecture, but the installer uses process.arch.
function readyPlatforms(release, version) {
  if (release.tag_name !== 'v' + version || !release.published_at || release.draft || release.prerelease) return [];
  const base = 'https://github.com/TechMW26/Talio/releases/download/' + release.tag_name + '/';
  const available = name => release.assets?.some(asset =>
    asset.name === name && asset.state === 'uploaded' && asset.size > 0 &&
    asset.browser_download_url === base + name && /^sha256:[a-f0-9]{64}$/i.test(asset.digest)
  );
  if (!available('SHA256SUMS.txt')) return [];
  const platforms = [];
  if (available(`Talio-${version}-arm64.dmg`) && available(`Talio-${version}-x64.dmg`)) platforms.push('darwin');
  if (available(`Talio.Setup.${version}.exe`)) platforms.push('win32');
  if (available(`Talio-${version}-x86_64.AppImage`) && available(`Talio-${version}-amd64.deb`)) platforms.push('linux');
  return platforms;
}

async function getLatestRelease(channel) {
  const now = Date.now();
  const cached = releases.get(channel);
  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    return cached.release;
  }
  try {
    // Share the authenticated, no-store source used by website downloads.
    // Anonymous GitHub quotas can otherwise strand the updater on an old version.
    const release = await fetchLatestGitHubRelease({ channel });
    const version = /^v?(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1];
    if (version && !release.draft && !release.prerelease) {
      const updatePlatforms = readyPlatforms(release, version);
      const packages = {};
      for (const asset of release.assets || []) {
        if ((updatePlatforms.includes('darwin') && [`Talio-${version}-arm64.dmg`, `Talio-${version}-x64.dmg`].includes(asset.name)) ||
            (updatePlatforms.includes('win32') && asset.name === `Talio.Setup.${version}.exe`)) {
          packages[asset.name] = { size: asset.size, sha256: asset.digest.slice(7) };
        }
      }
      const result = { latestVersion: version, updatePlatforms, packages };
      releases.set(channel, { release: result, timestamp: now });
      return result;
    }
  } catch {
    // fall through to cached/fallback
  }
  // Keep the existing version hint for older clients, but don't auto-install from stale data.
  return { latestVersion: cached?.release.latestVersion || FALLBACK_LATEST_VERSION, updatePlatforms: [] };
}

export async function GET(request) {
  const clientVersion = request.headers.get('x-app-version') || 'unknown';
  // Shipped native clients only send a version. 6.0.43 to 6.0.47 are Windows-only;
  // older unscoped requests must keep seeing the last complete release.
  const platform = request.headers.get('x-app-platform');
  const windows = platform === 'win32' || (!platform && ['6.0.43', '6.0.44', '6.0.45', '6.0.46', '6.0.47'].includes(clientVersion));
  const release = await getLatestRelease(windows ? 'windows' : 'all');
  // 6.0.42 is the only Windows client with both the pre-web auto-install
  // check and the unbounded CMD loop. Keep platform availability for the
  // web recovery screen, but don't offer its native bridge an EXE to run.
  const packages = { ...release.packages };
  if (clientVersion === '6.0.42' && release.latestVersion !== clientVersion) {
    delete packages[`Talio.Setup.${release.latestVersion}.exe`];
  }

  return NextResponse.json({
    minVersion: MIN_DESKTOP_VERSION,
    ...release,
    ...(release.packages && { packages }),
    message: 'A critical update is available. Please update Talio Desktop to continue.',
    clientVersion,
  }, { headers: { 'Cache-Control': 'no-store' } });
}
