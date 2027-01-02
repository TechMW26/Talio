import crypto from 'crypto'
import { isNewerDesktopVersion } from './desktopUpdates'

const DEFAULT_GITHUB_OWNER = 'TechMW26'
const DEFAULT_GITHUB_REPO = 'Talio'

export const RELEASE_PLATFORMS = Object.freeze({
  windows: {
    aliases: ['windows', 'win'],
    label: 'Windows 10/11 (64-bit)',
    pattern: /Talio\.Setup\..*\.exe$/i,
  },
  'mac-arm64': {
    aliases: ['mac-arm64', 'mac'],
    label: 'Apple Silicon (M-series)',
    pattern: /Talio-.*-arm64\.dmg$/i,
  },
  'mac-intel': {
    aliases: ['mac-intel'],
    label: 'Intel (x64)',
    pattern: /Talio-.*-x64\.dmg$/i,
  },
  linux: {
    aliases: ['linux'],
    label: 'Linux',
    pattern: /Talio-.*\.(appimage|deb|rpm|tar\.gz)$/i,
  },
})

function getReleaseConfig(env = process.env) {
  return {
    owner: env.GITHUB_OWNER || DEFAULT_GITHUB_OWNER,
    repo: env.GITHUB_REPO || DEFAULT_GITHUB_REPO,
    token: env.GITHUB_RELEASE_TOKEN || env.GITHUB_TOKEN || env.GH_TOKEN || '',
    assetName: env.RELEASE_ASSET_NAME || '',
  }
}

function githubHeaders(token) {
  return {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Talio-Release-Catalog',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

async function fetchRelease(path, {
  env = process.env,
  fetchImpl = fetch,
  cache = 'no-store',
} = {}) {
  const config = getReleaseConfig(env)
  const response = await fetchImpl(
    `https://api.github.com/repos/${config.owner}/${config.repo}/releases${path.startsWith('?') ? '' : '/'}${path}`,
    {
      headers: githubHeaders(config.token),
      cache,
      signal: AbortSignal.timeout(15_000),
    },
  )

  if (!response.ok) {
    const error = new Error(`GitHub release API returned ${response.status}`)
    error.code = 'GITHUB_RELEASE_UNAVAILABLE'
    error.status = response.status
    throw error
  }

  return response.json()
}

// Match the exact paths the shipped updater constructs, not just a release title.
// Rosetta reports the machine architecture, but the installer uses process.arch.
export function readyPlatforms(release, version) {
  if (release.tag_name !== 'v' + version || !release.published_at || release.draft || release.prerelease) return []
  const base = 'https://github.com/TechMW26/Talio/releases/download/' + release.tag_name + '/'
  const available = name => release.assets?.some(asset =>
    asset.name === name && asset.state === 'uploaded' && asset.size > 0 &&
    asset.browser_download_url === base + name && /^sha256:[a-f0-9]{64}$/i.test(asset.digest)
  )
  if (!available('SHA256SUMS.txt')) return []
  const platforms = []
  if (available(`Talio-${version}-arm64.dmg`) && available(`Talio-${version}-x64.dmg`)) platforms.push('darwin')
  if (available(`Talio.Setup.${version}.exe`)) platforms.push('win32')
  if (available(`Talio-${version}-x86_64.AppImage`) && available(`Talio-${version}-amd64.deb`)) platforms.push('linux')
  return platforms
}

// Earlier Windows fixes were published without moving the Latest tag.
// Each exception is bound to the verified installer and checksum file.
const windowsReleases = [
  ['6.0.48', 'c177b77e6576e524620bd52aecdd53e9ffdb736016d9e94682005035934e81cd', '244047eae8e5b5e80b76c3128d7c46073d0ef7d1daa18b6f604ba46061adc1cf'],
  ['6.0.47', 'ab4881eed386f5aaa5a35003a4912b9c4497ae925b3f4b67d981b82975eca4d2', '8ae3c6755d537867ffe5fe4fcdc1f3020eb8f24f1237d24e67f71dc05bee0a15'],
  ['6.0.45', '721e88ba55c1a9b718dd2e33fd3f3756d97c1e56f11eb06d18b295a04caa5e4e', 'bb43f601c49cd5ad40ea86b7822a481a0c5c3360b3643751e140222fadff8d53'],
  ['6.0.44', '41dbe9b68a6de5a0fce953d0902367ef482298cc21fa45d796aae19f3eed66db', '23ac38a6859b22b27beb8cc696867cf981365bb153a394290298a3a961550464'],
  ['6.0.43', '9c63afc67852ad4edd621fff8f9a785d6dd6faa01e57fbb574890efb19df8f4f', '54a77ad9aa070d6d23e33912c1346bb1da2f68c8798d5635e7448de9c5f80b49'],
]

// GitHub Latest can be a Windows hotfix. Never give an EXE-only feed to
// version-only clients or let it erase the macOS and Linux download links.
async function lastFullRelease(before, options) {
  const history = await fetchRelease('?per_page=25', options)
  let best
  for (const release of history) {
    const version = release.tag_name?.slice(1)
    if (!isNewerDesktopVersion(version, before) || isNewerDesktopVersion(version, '6.0.42')) continue
    if (best && !isNewerDesktopVersion(best.tag_name.slice(1), version)) continue
    if (readyPlatforms(release, version).length === 3) best = release
  }
  if (best) return best
  const baseline = await fetchRelease('tags/v6.0.42', options)
  if (readyPlatforms(baseline, '6.0.42').length !== 3) throw new Error('No complete desktop release')
  return baseline
}

export async function fetchLatestGitHubRelease(options = {}) {
  const latest = await fetchRelease('latest', options)
  const { channel = 'all' } = options
  if (latest.tag_name !== 'v6.0.42' && !windowsReleases.some(([version]) => latest.tag_name === 'v' + version)) {
    const version = latest.tag_name?.slice(1)
    if (channel === 'windows' || !isNewerDesktopVersion('6.0.42', version)) return latest
    const platforms = readyPlatforms(latest, version)
    if (platforms.length !== 1 || platforms[0] !== 'win32') return latest
    const full = await lastFullRelease(version, options)
    if (channel !== 'catalog') return full
    const installer = latest.assets.find(asset => asset.name === `Talio.Setup.${version}.exe`)
    return catalogWithWindows(latest, installer, full)
  }
  const base = latest.tag_name === 'v6.0.42' ? latest : await fetchRelease('tags/v6.0.42', options)
  if (channel !== 'windows' && channel !== 'catalog') return base
  for (const [version, installerHash, sumsHash] of windowsReleases) {
    const tag = 'v' + version
    const hotfix = latest.tag_name === tag ? latest : await fetchRelease('tags/' + tag, options).catch(error => {
      if (error.status === 404) return null
      throw error
    })
    if (!hotfix || hotfix.tag_name !== tag || hotfix.draft || hotfix.prerelease || !hotfix.published_at) continue
    const prefix = 'https://github.com/TechMW26/Talio/releases/download/' + tag + '/'
    const verified = (name, hash) => publishedAssets(hotfix).find(asset =>
      asset.name === name && asset.state === 'uploaded' && asset.size > 0 &&
      asset.browser_download_url === prefix + name && asset.digest === 'sha256:' + hash)
    const installer = verified('Talio.Setup.' + version + '.exe', installerHash)
    const sums = verified('SHA256SUMS.txt', sumsHash)
    if (!installer || !sums) continue
    if (channel === 'windows') return { ...hotfix, assets: [installer, sums] }
    return catalogWithWindows(hotfix, installer, base)
  }
  return base
}

function catalogWithWindows(release, installer, base) {
  const others = publishedAssets(base).filter(asset =>
    !RELEASE_PLATFORMS.windows.pattern.test(asset.name) && asset.name !== 'SHA256SUMS.txt')
  return { ...release, assets: [installer, ...others] }
}

function publishedAssets(release) {
  return Array.isArray(release?.assets)
    ? release.assets.filter((asset) => (
        asset?.name
        && asset?.browser_download_url
        && (!asset.state || asset.state === 'uploaded')
      ))
    : []
}

export function getCanonicalPlatform(platform) {
  const normalized = String(platform || '').trim().toLowerCase()
  return Object.entries(RELEASE_PLATFORMS)
    .find(([, config]) => config.aliases.includes(normalized))?.[0] || null
}

export function selectReleaseAssetForPlatform(release, platform) {
  const canonical = getCanonicalPlatform(platform)
  if (!canonical) return null
  return publishedAssets(release).find((asset) => (
    RELEASE_PLATFORMS[canonical].pattern.test(asset.name)
  )) || null
}

export function selectDefaultReleaseAsset(release, env = process.env) {
  const assets = publishedAssets(release)
  const configuredName = getReleaseConfig(env).assetName
  if (configuredName) {
    return assets.find((asset) => asset.name === configuredName) || null
  }

  return selectReleaseAssetForPlatform(release, 'windows')
    || selectReleaseAssetForPlatform(release, 'mac-arm64')
    || selectReleaseAssetForPlatform(release, 'mac-intel')
    || selectReleaseAssetForPlatform(release, 'linux')
    || assets.find((asset) => !/\.(blockmap|ya?ml|sha256|sha512|txt)$/i.test(asset.name))
    || null
}

function formatAssetSize(sizeBytes) {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return ''
  return `${Math.max(1, Math.round(sizeBytes / (1024 * 1024)))} MB`
}

function getPublicBaseUrl(request, env = process.env) {
  const configured = env.PUBLIC_BASE_URL || env.NEXT_PUBLIC_APP_URL || env.APP_URL
  if (configured) return configured.replace(/\/$/, '')

  // Do not let an untrusted Origin header influence a publicly cached response.
  const origin = request?.nextUrl?.origin || (request?.url ? new URL(request.url).origin : '')
  return origin ? origin.replace(/\/$/, '') : ''
}

export function buildPublicReleaseMetadata(release, request, env = process.env) {
  const baseUrl = getPublicBaseUrl(request, env)
  const downloads = {}

  for (const [platform, config] of Object.entries(RELEASE_PLATFORMS)) {
    const asset = selectReleaseAssetForPlatform(release, platform)
    downloads[platform] = asset
      ? {
          platform,
          label: config.label,
          fileName: asset.name,
          versionTag: /\/releases\/download\/(v\d+\.\d+\.\d+)\//.exec(asset.browser_download_url)?.[1] || release.tag_name,
          sizeLabel: formatAssetSize(asset.size),
          downloadUrl: `${baseUrl}/download/${platform}`,
          isAvailable: true,
        }
      : {
          platform,
          label: config.label,
          fileName: '',
          sizeLabel: '',
          downloadUrl: null,
          isAvailable: false,
          unavailableReason: 'Not published in latest release',
        }
  }

  // Preserve the historic `mac` key used by the current download UI.
  downloads.mac = {
    ...downloads['mac-arm64'],
    platform: 'mac',
    downloadUrl: downloads['mac-arm64'].isAvailable ? `${baseUrl}/download/mac` : null,
  }

  const defaultAsset = selectDefaultReleaseAsset(release, env)
  const version = release?.tag_name || null

  return {
    tagName: version,
    version: release?.name || (version ? `Talio Desktop ${version}` : null),
    versionTag: version,
    publishedAt: release?.published_at || release?.created_at || null,
    downloads,
    release_version: version,
    download_url: defaultAsset ? `${baseUrl}/download/latest` : null,
    file_name: defaultAsset?.name || null,
    published_at: release?.published_at || release?.created_at || null,
    release_name: release?.name || version,
    asset_size: defaultAsset?.size || null,
    content_type: defaultAsset?.content_type || 'application/octet-stream',
    downloaded_at: null,
    release_url: release?.html_url || null,
  }
}

export function verifyGitHubWebhookSignature(rawBody, signatureHeader, secret) {
  if (!secret || !signatureHeader?.startsWith('sha256=')) return false

  const supplied = Buffer.from(signatureHeader.slice(7), 'hex')
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest()

  return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected)
}

export async function getPublicReleaseMetadata(request, options = {}) {
  const release = await fetchLatestGitHubRelease({ ...options, channel: 'catalog' })
  return buildPublicReleaseMetadata(release, request, options.env || process.env)
}
