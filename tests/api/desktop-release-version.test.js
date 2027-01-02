jest.mock('@/lib/platform/releaseCatalog.server', () => ({
  ...jest.requireActual('@/lib/platform/releaseCatalog.server'), fetchLatestGitHubRelease: jest.fn(),
}))
import { fetchLatestGitHubRelease } from '@/lib/platform/releaseCatalog.server'
import { GET } from '@/app/api/desktop/min-version/route'

let now = Date.now()
beforeEach(() => {
  fetchLatestGitHubRelease.mockReset()
  now += 61000
  jest.spyOn(Date, 'now').mockReturnValue(now)
})
afterEach(() => jest.restoreAllMocks())

const request = () => GET(new Request('http://localhost/api/desktop/min-version')).then(res => res.json())
function published() {
  const assets = [
    'SHA256SUMS.txt', 'Talio-6.0.37-arm64.dmg', 'Talio-6.0.37-x64.dmg', 'Talio.Setup.6.0.37.exe',
    'Talio-6.0.37-amd64.deb', 'Talio-6.0.37-x86_64.AppImage',
  ].map(name => ({
    name, state: 'uploaded', size: 2000000, digest: 'sha256:' + 'a'.repeat(64),
    browser_download_url: 'https://github.com/TechMW26/Talio/releases/download/v6.0.37/' + name,
  }))
  return { assets, published_at: '2026-12-21T18:14:05Z', tag_name: 'v6.0.37' }
}
test('desktop updater reads the shared release catalog and does not cache its HTTP response', async () => {
  fetchLatestGitHubRelease.mockResolvedValue({ tag_name: 'v6.0.7' })
  const response = await GET(new Request('http://localhost/api/desktop/min-version', { headers: { 'x-app-version': '6.0.6' } }))
  expect(await response.json()).toMatchObject({ latestVersion: '6.0.7', clientVersion: '6.0.6' })
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(fetchLatestGitHubRelease).toHaveBeenCalledTimes(1)
})

test('only published packages with the exact native names enable the web handoff', async () => {
  fetchLatestGitHubRelease.mockResolvedValueOnce(published())
  const data = await request()
  expect(data).toMatchObject({ latestVersion: '6.0.37', updatePlatforms: ['darwin', 'win32', 'linux'] })
  expect(data.packages['Talio-6.0.37-arm64.dmg']).toEqual({ size: 2000000, sha256: 'a'.repeat(64) })
})

test('partial builds, mismatched download hosts and missing digests fail closed', async () => {
  const release = published()
  release.assets[2].state = 'starter'
  release.assets[3].browser_download_url = 'https://example.org/setup.exe'
  release.assets[4].digest = null
  fetchLatestGitHubRelease.mockResolvedValueOnce(release)
  expect(await request()).toMatchObject({ updatePlatforms: [], packages: {} })
})

test('6.0.42 preflight skips CMD without mutating the shared release or breaking Mac', async () => {
  fetchLatestGitHubRelease.mockResolvedValueOnce(JSON.parse(JSON.stringify(published()).replaceAll('6.0.37', '6.0.43')))
  const data = await GET(new Request('http://localhost/api/desktop/min-version', {
    headers: { 'x-app-version': '6.0.42' },
  })).then(res => res.json())
  expect(data.packages['Talio.Setup.6.0.43.exe']).toBeUndefined()
  expect(data.updatePlatforms).toContain('win32')
  expect(data.packages['Talio-6.0.43-arm64.dmg']).toBeTruthy()
  expect((await request()).packages['Talio.Setup.6.0.43.exe']).toBeTruthy()
})

test('Windows recovery and native preflight caches stay isolated across platform requests', async () => {
  fetchLatestGitHubRelease.mockImplementation(({ channel }) => {
    const windows = channel === 'windows'
    const release = JSON.parse(JSON.stringify(published()).replaceAll('6.0.37', windows ? '6.0.44' : '6.0.42'))
    if (windows) release.assets = release.assets.filter(asset => /exe$|txt$/.test(asset.name))
    return Promise.resolve(release)
  })
  const check = (platform, version = '6.0.42') => GET(new Request('https://app.talio.in/api/desktop/min-version', {
    headers: { 'x-app-version': version, ...(platform && { 'x-app-platform': platform }) },
  })).then(res => res.json())
  const win = await check('win32')
  expect(win).toMatchObject({ latestVersion: '6.0.44', updatePlatforms: ['win32'], packages: {} })
  expect(Object.keys(win.packages)).toHaveLength(0)
  for (const platform of [null, 'darwin', 'linux', 'invalid']) {
    expect(await check(platform)).toMatchObject({ latestVersion: '6.0.42' })
  }
  expect((await check(null, '6.0.43')).packages['Talio.Setup.6.0.44.exe']).toBeDefined()
  expect((await check(null, '6.0.44')).packages['Talio.Setup.6.0.44.exe']).toBeDefined()
  expect((await check(null, '6.0.46')).latestVersion).toBe('6.0.44')
  expect((await check(null, '6.0.47')).latestVersion).toBe('6.0.44')
  expect((await check('darwin', '6.0.46')).latestVersion).toBe('6.0.42')
  expect((await check('win32', '6.0.41')).latestVersion).toBe('6.0.44')
  expect(fetchLatestGitHubRelease).toHaveBeenCalledTimes(2)
})

test.each([{ draft: true }, { prerelease: true }, { tag_name: 'v6.0.38-rc' }, { published_at: null }])(
  'never starts a background install for %j', async changes => {
    fetchLatestGitHubRelease.mockResolvedValueOnce({ ...published(), ...changes })
    expect((await request()).updatePlatforms).toEqual([])
  }
)

test('an outage after cache expiry cannot trigger a stale install', async () => {
  fetchLatestGitHubRelease.mockResolvedValueOnce(published()).mockRejectedValueOnce(new Error('offline'))
  await request()
  now += 61000
  Date.now.mockReturnValue(now)
  expect(await request()).toMatchObject({ latestVersion: '6.0.37', updatePlatforms: [] })
})
