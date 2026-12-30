jest.mock('@electron/osx-sign', () => ({ signAsync: jest.fn(async () => {}) }), { virtual: true })
jest.mock('@electron/notarize', () => ({ notarize: jest.fn(async () => {}) }), { virtual: true })
jest.mock('../../desktop-app/src/macSigningPolicy', () => ({
  ...jest.requireActual('../../desktop-app/src/macSigningPolicy'), verifyMacApp: jest.fn(async () => ({})),
}))
const { signAsync } = require('@electron/osx-sign')
const { notarize } = require('@electron/notarize')
const { verifyMacApp } = require('../../desktop-app/src/macSigningPolicy')
const signMac = require('../../desktop-app/scripts/sign-mac')
const { default: afterSign, notarizeDiskImage } = require('../../desktop-app/scripts/notarize')
const validate = jest.spyOn(require('node:child_process'), 'execFileSync').mockImplementation(() => {})
afterAll(() => validate.mockRestore())
const context = { electronPlatformName: 'darwin', appOutDir: '/build', packager: { appInfo: { productFilename: 'Talio', version: require('../../desktop-app/package.json').version } } }
const originalEnv = process.env
beforeEach(() => { jest.clearAllMocks(); process.env = {}; verifyMacApp.mockResolvedValue({}); notarize.mockResolvedValue() })
afterEach(() => { process.env = originalEnv })

test.each([undefined, '-'])('signer refuses missing/ad-hoc identity %s', async identity => {
  await expect(signMac({ app: '/build/Talio.app', identity })).rejects.toThrow('Developer ID')
  expect(signAsync).not.toHaveBeenCalled()
})
test('signer preserves Electron options and assigns stable helper identifiers synchronously', async () => {
  const base = { entitlements: 'entitlements.plist', hardenedRuntime: true, additionalArguments: ['--timestamp'] }
  await signMac({ app: '/build/Talio.app', identity: 'certificate-hash', optionsForFile: () => base })
  const options = signAsync.mock.calls[0][0]
  expect(options.optionsForFile('/build/Talio.app')).toEqual(base)
  expect(options.optionsForFile('/build/Talio.app/Contents/Resources/mira-control')).toEqual({ ...base, additionalArguments: ['--timestamp', '--identifier', 'in.talio.desktop.mira-control'] })
  expect(options.optionsForFile('/build/Talio.app/Contents/Resources/agent-s/mira-agent-s').additionalArguments).toContain('in.talio.desktop.mira-agent-s')
  expect(verifyMacApp).toHaveBeenCalledWith('/build/Talio.app')
})
test.each([{ CI: 'true' }, { REQUIRE_NOTARIZATION: 'true' }])('missing release notary credentials fail closed', async env => {
  process.env = env
  await expect(afterSign(context)).rejects.toThrow('credentials are required')
  expect(notarize).not.toHaveBeenCalled()
})
test('local signed validation may run without notarization', async () => {
  const log = jest.spyOn(console, 'log').mockImplementation(() => {})
  await afterSign(context)
  expect(verifyMacApp).toHaveBeenCalled()
  expect(notarize).not.toHaveBeenCalled()
  log.mockRestore()
})
const signedRelease = {
  CI: 'true', REQUIRE_NOTARIZATION: 'true', GITHUB_ACTIONS: 'true',
  GITHUB_REPOSITORY: 'TechMW26/Talio', GITHUB_EVENT_NAME: 'push',
  GITHUB_REF: 'refs/heads/main', TALIO_SIGNED_UNNOTARIZED_RELEASE: '6.0.42',
}
test('the expired 6.0.42 exception cannot authorize a later release', async () => {
  process.env = { ...signedRelease }
  await expect(afterSign(context)).rejects.toThrow('credentials are required')
  expect(verifyMacApp).toHaveBeenCalledWith('/build/Talio.app')
  expect(notarize).not.toHaveBeenCalled()
  expect(validate).not.toHaveBeenCalled()
})
test.each(['6.0.37', '6.0.38', '6.0.39', '6.0.40', '6.0.41', '6.0.43'])('other %s flags still require Apple acceptance and stapling', async version => {
  process.env = { ...signedRelease, TALIO_SIGNED_UNNOTARIZED_RELEASE: version, APPLE_KEYCHAIN_PROFILE: 'test-profile' }
  await afterSign(context)
  expect(verifyMacApp).toHaveBeenCalledWith('/build/Talio.app')
  expect(notarize).toHaveBeenCalledTimes(1)
  expect(validate).toHaveBeenCalledTimes(1)
})
test.each([
  { GITHUB_ACTIONS: '' }, { GITHUB_REPOSITORY: 'other/Talio' },
  { GITHUB_EVENT_NAME: 'workflow_dispatch' }, { GITHUB_REF: 'refs/heads/test' },
  { TALIO_SIGNED_UNNOTARIZED_RELEASE: '6.0.36' },
])('wrong release context requires notarization: %j', async changes => {
  process.env = { ...signedRelease, ...changes }
  await expect(afterSign(context)).rejects.toThrow('credentials are required')
})
test.each(['6.0.38', '6.0.39', '6.0.40', '6.0.41', '6.0.43'])('approval does not apply to binary %s', async version => {
  process.env = { ...signedRelease }
  const appInfo = { ...context.packager.appInfo, version }
  await expect(afterSign({ ...context, packager: { appInfo } })).rejects.toThrow('credentials are required')
})
test('the approved release cannot bypass signature verification', async () => {
  process.env = { ...signedRelease }
  verifyMacApp.mockRejectedValueOnce(new Error('Invalid signature'))
  await expect(afterSign(context)).rejects.toThrow('Invalid signature')
  expect(notarize).not.toHaveBeenCalled()
})
test.each(['true', '6.0.31', '6.0.34', '6.0.35', '6.0.36', '6.0.37', '6.0.38', '6.0.39', '6.0.40', ''])('release flags do not bypass notarization: %s', async value => {
  process.env = { CI: 'true', TALIO_SIGNED_UNNOTARIZED_RELEASE: value }
  await expect(afterSign(context)).rejects.toThrow('credentials are required')
})
test('CI notarization failure prevents release', async () => {
  process.env = { CI: 'true', APPLE_KEYCHAIN_PROFILE: 'test-profile' }
  notarize.mockRejectedValueOnce(new Error('401 fake-sensitive-provider-output'))
  await expect(afterSign(context)).rejects.toThrow(/^Apple authentication failed for Talio\.app$/)
  expect(validate).not.toHaveBeenCalled()
})
test('valid notarization credentials reach Apple only after signature validation', async () => {
  process.env = { CI: 'true', APPLE_KEYCHAIN_PROFILE: 'test-profile' }
  await afterSign(context)
  expect(notarize).toHaveBeenCalledWith({ appPath: '/build/Talio.app', keychainProfile: 'test-profile' })
  expect(verifyMacApp.mock.invocationCallOrder[0]).toBeLessThan(notarize.mock.invocationCallOrder[0])
})
test.each(['/build/Talio.app', '/build/Talio.dmg'])('validates the stapled ticket after Apple acceptance: %s', async target => {
  process.env = { CI: 'true', APPLE_ID: 'fixture', APPLE_ID_PASSWORD: 'fixture', APPLE_TEAM_ID: 'fixture' }
  const run = () => target.endsWith('.app') ? afterSign(context) : notarizeDiskImage(target)
  await run()
  expect(notarize).toHaveBeenCalledWith(expect.objectContaining({ appPath: target }))
  expect(validate).toHaveBeenCalledWith('xcrun', ['stapler', 'validate', target], expect.anything())
  expect(notarize.mock.invocationCallOrder[0]).toBeLessThan(validate.mock.invocationCallOrder[0])
  validate.mockImplementationOnce(() => { throw new Error('missing ticket') })
  await expect(run()).rejects.toThrow('missing ticket')
})
test('a DMG can never skip Apple acceptance', async () => {
  await expect(notarizeDiskImage('/build/Talio.dmg')).rejects.toThrow('credentials are required')
  await expect(notarizeDiskImage('/build/Talio.zip')).rejects.toThrow('Expected a signed DMG')
})
test('non-macOS builds do not need Apple credentials', async () => {
  process.env = { CI: 'true' }
  await afterSign({ ...context, electronPlatformName: 'win32' })
  expect(verifyMacApp).not.toHaveBeenCalled()
  expect(notarize).not.toHaveBeenCalled()
})
