import {
  buildPublicReleaseMetadata,
  fetchLatestGitHubRelease,
  getPublicReleaseMetadata,
  getCanonicalPlatform,
  selectDefaultReleaseAsset,
  selectReleaseAssetForPlatform,
  verifyGitHubWebhookSignature,
} from '@/lib/platform/releaseCatalog.server'
import crypto from 'crypto'
import { GET as download } from '@/app/download/[platform]/route'
import { GET as defaultDownload } from '@/app/download/latest/route'

const release = {
  tag_name: 'v2.4.0',
  name: 'Talio Desktop 2.4.0',
  published_at: '2026-08-31T10:00:00.000Z',
  html_url: 'https://github.com/TechMW26/Talio/releases/tag/v2.4.0',
  assets: [
    { name: 'latest.yml', browser_download_url: 'https://assets/latest.yml', size: 100 },
    { name: 'Talio.Setup.2.4.0.exe', browser_download_url: 'https://assets/windows', size: 100_000_000 },
    { name: 'Talio-2.4.0-arm64.dmg', browser_download_url: 'https://assets/arm', size: 90_000_000 },
    { name: 'Talio-2.4.0-x64.dmg', browser_download_url: 'https://assets/intel', size: 95_000_000 },
  ],
}

describe('serverless desktop release catalog', () => {
  test('does not allow an Origin header to poison cached download links', () => {
    const request = new Request('https://app.talio.in/api/latest-release', { headers: { Origin: 'https://untrusted.test' } })
    expect(buildPublicReleaseMetadata(release, request, {}).download_url).toBe('https://app.talio.in/download/latest')
  })
  test('normalizes platform aliases and rejects unknown platforms', () => {
    expect(getCanonicalPlatform('mac')).toBe('mac-arm64')
    expect(getCanonicalPlatform('WIN')).toBe('windows')
    expect(getCanonicalPlatform('android')).toBeNull()
  })

describe('Windows-only release', () => {
  const base = {
    tag_name: 'v6.0.42',
    assets: ['Talio.Setup.6.0.42.exe', 'Talio-6.0.42-arm64.dmg', 'Talio-6.0.42-x64.dmg', 'Talio-6.0.42-amd64.deb']
      .map(name => ({ name, browser_download_url: 'https://github.com/TechMW26/Talio/releases/download/v6.0.42/' + name })),
  }
  const hotfix = {
    tag_name: 'v6.0.43', published_at: '2026-12-30T14:00:00Z',
    assets: [
      ['Talio.Setup.6.0.43.exe', '9c63afc67852ad4edd621fff8f9a785d6dd6faa01e57fbb574890efb19df8f4f', 122677530],
      ['SHA256SUMS.txt', '54a77ad9aa070d6d23e33912c1346bb1da2f68c8798d5635e7448de9c5f80b49', 89],
    ].map(([name, hash, size]) => ({
      name, size, state: 'uploaded', digest: 'sha256:' + hash,
      browser_download_url: 'https://github.com/TechMW26/Talio/releases/download/v6.0.43/' + name,
    })),
  }
  const respond = (win = hotfix, latest = base) => jest.fn(async url => ({
    ok: true, json: async () => url.endsWith('/latest') ? latest : url.endsWith('/v6.0.43') ? win : base,
  }))

  const bundle = {
    tag_name: 'v6.0.44', published_at: '2026-12-31T13:00:00Z',
    assets: [
      ['Talio.Setup.6.0.44.exe', '41dbe9b68a6de5a0fce953d0902367ef482298cc21fa45d796aae19f3eed66db'],
      ['SHA256SUMS.txt', '23ac38a6859b22b27beb8cc696867cf981365bb153a394290298a3a961550464'],
    ].map(([name, hash]) => ({
      name, size: 1234, state: 'uploaded', digest: 'sha256:' + hash,
      browser_download_url: 'https://github.com/TechMW26/Talio/releases/download/v6.0.44/' + name,
    })),
  }
  const bundled = candidate => async url => url.endsWith('/v6.0.44') ?
    { ok: true, json: async () => candidate } : respond()(url)
  test('Windows receives the verified 6.0.48 one-time setup build ahead of 6.0.47', async () => {
    const build = { ...bundle, tag_name: 'v6.0.48', assets: [
      ['Talio.Setup.6.0.48.exe', 'c177b77e6576e524620bd52aecdd53e9ffdb736016d9e94682005035934e81cd'],
      ['SHA256SUMS.txt', '244047eae8e5b5e80b76c3128d7c46073d0ef7d1daa18b6f604ba46061adc1cf'],
    ].map(([name, hash]) => ({
      name, size: 1234, state: 'uploaded', digest: 'sha256:' + hash,
      browser_download_url: 'https://github.com/TechMW26/Talio/releases/download/v6.0.48/' + name,
    })) }
    const fetchImpl = async url => url.endsWith('/v6.0.48') ? { ok: true, json: async () => build } : bundled(bundle)(url)
    expect(await fetchLatestGitHubRelease({ channel: 'windows', fetchImpl })).toEqual(build)
    expect(await fetchLatestGitHubRelease({ fetchImpl })).toEqual(base)
    const tampered = { ...build, assets: [{ ...build.assets[0], digest: 'sha256:' + '0'.repeat(64) }, build.assets[1]] }
    const fallback = async url => url.endsWith('/v6.0.48') ? { ok: true, json: async () => tampered } : bundled(bundle)(url)
    expect(await fetchLatestGitHubRelease({ channel: 'windows', fetchImpl: fallback })).toEqual(bundle)
  })
  test('Windows receives the verified 6.0.47 always-on build ahead of 6.0.45', async () => {
    const build = { ...bundle, tag_name: 'v6.0.47', assets: [
      ['Talio.Setup.6.0.47.exe', 'ab4881eed386f5aaa5a35003a4912b9c4497ae925b3f4b67d981b82975eca4d2'],
      ['SHA256SUMS.txt', '8ae3c6755d537867ffe5fe4fcdc1f3020eb8f24f1237d24e67f71dc05bee0a15'],
    ].map(([name, hash]) => ({
      name, size: 1234, state: 'uploaded', digest: 'sha256:' + hash,
      browser_download_url: 'https://github.com/TechMW26/Talio/releases/download/v6.0.47/' + name,
    })) }
    const fetchImpl = async url => url.endsWith('/v6.0.47') ? { ok: true, json: async () => build } : bundled(bundle)(url)
    expect(await fetchLatestGitHubRelease({ channel: 'windows', fetchImpl })).toEqual(build)
    expect(await fetchLatestGitHubRelease({ fetchImpl })).toEqual(base)
    const tampered = { ...build, assets: [{ ...build.assets[0], digest: 'sha256:' + '0'.repeat(64) }, build.assets[1]] }
    const fallback = async url => url.endsWith('/v6.0.47') ? { ok: true, json: async () => tampered } : bundled(bundle)(url)
    expect(await fetchLatestGitHubRelease({ channel: 'windows', fetchImpl: fallback })).toEqual(bundle)
  })
  test('Windows receives the verified 6.0.45 Watchdog fix ahead of 6.0.44', async () => {
    const fix = { ...bundle, tag_name: 'v6.0.45', assets: [
      ['Talio.Setup.6.0.45.exe', '721e88ba55c1a9b718dd2e33fd3f3756d97c1e56f11eb06d18b295a04caa5e4e'],
      ['SHA256SUMS.txt', 'bb43f601c49cd5ad40ea86b7822a481a0c5c3360b3643751e140222fadff8d53'],
    ].map(([name, hash]) => ({
      name, size: 1234, state: 'uploaded', digest: 'sha256:' + hash,
      browser_download_url: 'https://github.com/TechMW26/Talio/releases/download/v6.0.45/' + name,
    })) }
    const fetchImpl = async url => url.endsWith('/v6.0.45') ? { ok: true, json: async () => fix } : bundled(bundle)(url)
    expect(await fetchLatestGitHubRelease({ channel: 'windows', fetchImpl })).toEqual(fix)
    expect(await fetchLatestGitHubRelease({ fetchImpl })).toEqual(base)
    const tampered = { ...fix, assets: [{ ...fix.assets[0], digest: 'sha256:' + '0'.repeat(64) }, fix.assets[1]] }
    const fallback = async url => url.endsWith('/v6.0.45') ? { ok: true, json: async () => tampered } : bundled(bundle)(url)
    expect(await fetchLatestGitHubRelease({ channel: 'windows', fetchImpl: fallback })).toEqual(bundle)
  })
  test('only Windows receives the exact verified bundle and checksum', async () => {
    const fetchImpl = bundled(bundle)
    expect(await fetchLatestGitHubRelease({ channel: 'windows', fetchImpl })).toEqual(bundle)
    expect(await fetchLatestGitHubRelease({ fetchImpl })).toEqual(base)
    const meta = await getPublicReleaseMetadata(undefined, { env: {}, fetchImpl })
    expect(meta.downloads.windows.versionTag).toBe('v6.0.44')
    expect(meta.downloads.mac.versionTag).toBe('v6.0.42')
    expect(meta.downloads.linux.versionTag).toBe('v6.0.42')
  })
  test.each([
    { draft: true }, { prerelease: true }, { published_at: null }, { assets: bundle.assets.slice(0, 1) },
    { assets: [{ ...bundle.assets[0], digest: hotfix.assets[0].digest }, bundle.assets[1]] },
    { assets: [bundle.assets[0], { ...bundle.assets[1], digest: hotfix.assets[1].digest }] },
  ])('falls back to the prior verified Windows installer for an invalid bundle %#', async changes => {
    const fetchImpl = bundled({ ...bundle, ...changes })
    expect(await fetchLatestGitHubRelease({ channel: 'windows', fetchImpl })).toEqual(hotfix)
  })

  test('catalog keeps the original package links for every other platform', async () => {
    const meta = await getPublicReleaseMetadata(undefined, { env: {}, fetchImpl: respond() })
    expect(meta.file_name).toBe(hotfix.assets[0].name)
    expect(meta.downloads.windows.versionTag).toBe('v6.0.43')
    for (const platform of ['mac', 'mac-arm64', 'mac-intel', 'linux']) {
      expect(meta.downloads[platform]).toMatchObject({ versionTag: 'v6.0.42', isAvailable: true })
    }
    expect(await fetchLatestGitHubRelease({ fetchImpl: respond(hotfix, hotfix) })).toEqual(base)
  })

  test.each([
    { draft: true }, { prerelease: true }, { published_at: null }, { assets: hotfix.assets.slice(0, 1) },
    { assets: [{ ...hotfix.assets[0], digest: 'sha256:' + '1'.repeat(64) }, hotfix.assets[1]] },
    { assets: [{ ...hotfix.assets[0], browser_download_url: 'https://example.org/setup.exe' }, hotfix.assets[1]] },
  ])('does not route to an unapproved or incomplete build %#', async changes => {
    const fetchImpl = respond({ ...hotfix, ...changes })
    expect(await fetchLatestGitHubRelease({ channel: 'windows', fetchImpl })).toEqual(base)
  })

  function published(version, windowsOnly = false) {
    const names = ['SHA256SUMS.txt', `Talio.Setup.${version}.exe`]
    if (!windowsOnly) names.push(`Talio-${version}-arm64.dmg`, `Talio-${version}-x64.dmg`,
      `Talio-${version}-amd64.deb`, `Talio-${version}-x86_64.AppImage`)
    return {
      tag_name: 'v' + version, published_at: '2027-01-02T10:58:28Z',
      assets: names.map(name => ({
        name, size: 1234, state: 'uploaded', digest: 'sha256:' + 'a'.repeat(64),
        browser_download_url: `https://github.com/TechMW26/Talio/releases/download/v${version}/${name}`,
      })),
    }
  }

  test('a Windows-only latest tag cannot block Mac or Linux startup and downloads', async () => {
    const latest = published('6.0.46', true)
    const full = published('6.0.42')
    const fetchImpl = async url => ({ ok: true, json: async () => url.endsWith('/latest') ? latest : [latest, bundle, full] })
    expect(await fetchLatestGitHubRelease({ fetchImpl })).toEqual(full)
    expect(await fetchLatestGitHubRelease({ fetchImpl, channel: 'windows' })).toEqual(latest)
    const meta = await getPublicReleaseMetadata(undefined, { fetchImpl, env: {} })
    expect(meta.downloads.windows.versionTag).toBe('v6.0.46')
    for (const platform of ['mac', 'mac-arm64', 'mac-intel', 'linux']) {
      expect(meta.downloads[platform]).toMatchObject({ versionTag: 'v6.0.42', isAvailable: true })
    }
  })

  test('picks the newest earlier complete release, not an older, draft or damaged package', async () => {
    const latest = published('6.0.52', true)
    const complete = published('6.0.48')
    const broken = published('6.0.51')
    broken.assets.find(asset => asset.name.endsWith('arm64.dmg')).digest = null
    const history = [published('6.0.42'), { ...published('6.0.50'), draft: true },
      { ...published('6.0.49'), prerelease: true }, published('6.0.53'), broken, complete, published('6.0.47')]
    const fetchImpl = async url => ({ ok: true, json: async () => url.endsWith('/latest') ? latest : history })
    expect(await fetchLatestGitHubRelease({ fetchImpl })).toEqual(complete)
  })

  test('when the history page has only Windows updates the baseline still needs verified assets', async () => {
    const latest = published('6.0.52', true)
    const baseline = published('6.0.42')
    const fetchImpl = async url => ({ ok: true, json: async () =>
      url.endsWith('/latest') ? latest : url.includes('per_page') ? [latest] : baseline })
    expect(await fetchLatestGitHubRelease({ fetchImpl })).toEqual(baseline)
    baseline.assets.shift()
    await expect(fetchLatestGitHubRelease({ fetchImpl })).rejects.toThrow('No complete desktop release')
  })

  test('a later complete release supersedes the exception without fetching the pinned tag', async () => {
    const next = published('6.0.49')
    const fetchImpl = respond(hotfix, next)
    expect(await fetchLatestGitHubRelease({ channel: 'windows', fetchImpl })).toEqual(next)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  test('download redirects use platform-specific packages', async () => {
    const original = global.fetch
    global.fetch = respond()
    try {
      for (const [platform, asset] of [['win', hotfix.assets[0]], ['windows', hotfix.assets[0]],
        ['mac', base.assets[1]], ['mac-intel', base.assets[2]], ['linux', base.assets[3]]]) {
        const response = await download(null, { params: { platform } })
        expect(response.headers.get('location')).toBe(asset.browser_download_url)
      }
      expect((await defaultDownload()).headers.get('location')).toBe(hotfix.assets[0].browser_download_url)
      expect((await download(null, { params: { platform: 'android' } })).status).toBe(400)
    } finally {
      global.fetch = original
    }
  })
})

  test('selects exact platform assets and a stable default', () => {
    expect(selectReleaseAssetForPlatform(release, 'mac-intel')?.name).toContain('x64.dmg')
    expect(selectReleaseAssetForPlatform(release, 'linux')).toBeNull()
    expect(selectDefaultReleaseAsset(release)?.name).toContain('.exe')
  })

  test('honors an explicitly configured default asset', () => {
    expect(selectDefaultReleaseAsset(release, {
      RELEASE_ASSET_NAME: 'Talio-2.4.0-arm64.dmg',
    })?.name).toContain('arm64.dmg')
  })

  test('builds backward-compatible metadata without local filesystem state', () => {
    const metadata = buildPublicReleaseMetadata(release, undefined, {
      NEXT_PUBLIC_APP_URL: 'https://app.talio.in/',
    })

    expect(metadata).toMatchObject({
      versionTag: 'v2.4.0',
      file_name: 'Talio.Setup.2.4.0.exe',
      download_url: 'https://app.talio.in/download/latest',
    })
    expect(metadata.downloads.windows.downloadUrl).toBe('https://app.talio.in/download/windows')
    expect(metadata.downloads.mac.downloadUrl).toBe('https://app.talio.in/download/mac')
    expect(metadata.downloads.linux.isAvailable).toBe(false)
  })

  test('verifies webhook signatures using constant-time byte comparison', () => {
    const body = JSON.stringify({ action: 'published' })
    const secret = 'webhook-secret'
    const signature = `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`

    expect(verifyGitHubWebhookSignature(body, signature, secret)).toBe(true)
    expect(verifyGitHubWebhookSignature(body, `${signature}00`, secret)).toBe(false)
    expect(verifyGitHubWebhookSignature(body, '', secret)).toBe(false)
  })
})
