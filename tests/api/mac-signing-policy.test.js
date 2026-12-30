const fs = require('fs')
const path = require('path')
const { APP_ID, TEAM_ID, HELPER_IDS, verifyMacApp, designatedRequirement } = require('../../desktop-app/src/macSigningPolicy')

const app = '/build/Talio.app'
function signedRun(change = value => value) {
  return jest.fn(async (_, args) => {
    if (args[0] !== '--display') return { stdout: '', stderr: '' }
    const target = args[args.length - 1]
    const relative = path.relative(app, target)
    const id = relative ? HELPER_IDS[relative] : APP_ID
    return { stdout: '', stderr: change(`Identifier=${id}\nTeamIdentifier=${TEAM_ID}\nAuthority=Developer ID Application: Talio\ndesignated => ${designatedRequirement(id)}\n`, target) }
  })
}
test('stable bundle and helper identities are verified against Apple and the pinned team', async () => {
  const run = signedRun()
  await expect(verifyMacApp(app, { run })).resolves.toEqual({ appId: APP_ID, teamId: TEAM_ID })
  expect(run).toHaveBeenCalledTimes(6)
  for (const [, args] of run.mock.calls.filter(([, args]) => args[0] === '--verify')) {
    expect(args).toContain('--strict')
    expect(args).toContain('-R')
    expect(args.join(' ')).toContain('anchor apple generic')
    expect(args.join(' ')).toContain(TEAM_ID)
  }
  expect(run.mock.calls[0][1]).toContain('--deep')
})
test.each([
  text => text.replace(`TeamIdentifier=${TEAM_ID}`, 'TeamIdentifier=not set') + 'Signature=adhoc\n',
  text => text.replace(`TeamIdentifier=${TEAM_ID}`, 'TeamIdentifier=OTHERTEAM1'),
  text => text.replace(`Identifier=${APP_ID}\n`, 'Identifier=other.app\n'),
  text => text.replace(/designated => .*/, 'designated => cdhash H"123456"'),
])('rejects unstable or wrong signing metadata', async change => {
  await expect(verifyMacApp(app, { run: signedRun(change) })).rejects.toThrow('Unstable macOS signing identity')
})
test('rejects a helper with a content-derived identifier even if the app is correctly signed', async () => {
  const run = signedRun((text, target) => target.endsWith('/mira-control') ? text.replace(HELPER_IDS['Contents/Resources/mira-control'], 'mira-control-UUID') : text)
  await expect(verifyMacApp(app, { run })).rejects.toThrow('mira-control')
})
test('propagates invalid signatures, missing helpers and codesign failures', async () => {
  const run = jest.fn().mockRejectedValue(new Error('code object is not signed at all'))
  await expect(verifyMacApp(app, { run })).rejects.toThrow('not signed')
  expect(run).toHaveBeenCalledTimes(1)
})
test('macOS packaging cannot silently fall back to ad-hoc signing', () => {
  const build = require('../../desktop-app/package.json').build
  expect(build.appId).toBe(APP_ID)
  expect(build.mac.forceCodeSigning).toBe(true)
  expect(build.mac.identity).toContain(TEAM_ID)
  expect(build.mac.identity).not.toContain('Developer ID Application:') // Builder selects the distribution certificate type.
  expect(build.mac.sign).toBe('scripts/sign-mac.js')
  expect(build.mac.binaries).toEqual(Object.keys(HELPER_IDS))
  expect(build.afterSign).toBe('scripts/notarize.js')
  expect(build.mac.notarize).toBe(false) // Single explicit afterSign notary owner.
})
test('the installer checks identities before any removal or privileged replacement', () => {
  const source = fs.readFileSync('desktop-app/src/main.js', 'utf8')
  const verify = source.indexOf('await verifyMacApp(newAppPath)')
  expect(verify).toBeGreaterThan(0)
  expect(verify).toBeLessThan(source.indexOf("var rm = spawn('/bin/rm'", verify))
  expect(verify).toBeLessThan(source.indexOf("var shellCmd = '/bin/rm", verify))
  expect(source).not.toContain('tccutil reset')
})
test('only full hand-accepted releases can publish after the pinned 6.0.42 exception', () => {
  const workflow = fs.readFileSync('.github/workflows/desktop-agent-s.yml', 'utf8')
  for (const name of ['MAC_CSC_LINK', 'MAC_CSC_KEY_PASSWORD', 'APPLE_ID', 'APPLE_ID_PASSWORD', 'APPLE_TEAM_ID']) expect(workflow).toContain('secrets.' + name)
  expect(workflow).toContain("CSC_IDENTITY_AUTO_DISCOVERY: ${{ runner.os == 'macOS' && 'true' || 'false' }}")
  expect(workflow).toContain("REQUIRE_NOTARIZATION: ${{ runner.os == 'macOS' && 'true' || 'false' }}")
  expect(workflow).toContain("required_secrets='CSC_LINK CSC_KEY_PASSWORD APPLE_TEAM_ID'")
  expect(workflow).toContain('required_secrets="$required_secrets APPLE_ID APPLE_ID_PASSWORD"')
  expect(workflow).toContain("github.event_name == 'push' && github.repository == 'TechMW26/Talio'")
  expect(workflow).toContain("github.ref == 'refs/heads/main' && github.event.before == '18be1fb72e8967b63e237eb3de5357ccec304f3c'")
  expect(workflow).toContain(`test "$(git rev-parse HEAD:desktop-app)" = '9c21e7da257fc903363edd0d9c84b92efcc4f574'`)
  expect(workflow).toContain("github.event_name == 'workflow_dispatch' && inputs.desktop_acceptance_verified")
  expect(workflow.split('  publish:')[1]).not.toContain('needs.approval.outputs.exception')
  expect(workflow.split('  publish:')[1]).toContain("github.event_name == 'workflow_dispatch' && inputs.desktop_acceptance_verified")
  expect(workflow).toContain('dist/win-unpacked/resources/TalioUpdate.exe')
  expect(workflow).toContain('node scripts/test-windows-update.js')
  expect(workflow).toContain("$env:TALIO_SIGNED_UNNOTARIZED_RELEASE -eq '6.0.42' -and $pkg.version -eq '6.0.42'")
  expect(workflow).toContain('Get-AuthenticodeSignature')
  expect(workflow).toContain('validation_only=true')
  expect(workflow).toContain("if [ \"$TALIO_SIGNED_UNNOTARIZED_RELEASE\" != '6.0.42' ]; then")
  expect(workflow).toContain('cmp ../src/guardian.js "$app/Contents/Resources/app.asar.unpacked/src/guardian.js"')
  expect(workflow).toContain('notarizeDiskImage(process.argv[1])')
  expect(workflow).toContain('xcrun stapler validate ./*.dmg')
  expect(workflow).toContain('xcrun stapler validate "$app"')
  expect(workflow).toContain('verify_app "$verify_dir" ZIP')
  expect(workflow).toContain('verify_app "$mount_dir" DMG')
  expect(workflow).toContain('verifyMacApp(process.argv[1])')
  expect(workflow).toContain('lipo -archs')
  const body = workflow.split('body: |')[1].split('files: |')[0]
  expect(body).toContain('before opening your workspace')
  expect(workflow).toContain("'src/desktopUpdate.js', 'src/update.html'")
  expect(body).toContain('one-time manual install')
  expect(body).not.toMatch(/Windows installer is unsigned|Mac builds are not notarized/)
  expect(body).not.toMatch(/stapled|hands-on|Gatekeeper/i)
  const { version } = require('../../desktop-app/package.json')
  const lock = require('../../desktop-app/package-lock.json')
  expect(lock.version).toBe(version)
  expect(lock.packages[''].version).toBe(version)
  expect(workflow).toContain('tag_name: v' + version)
  expect(workflow).toContain('gh release edit v' + version + ' --repo')
  expect(workflow).toContain('codesign --verify --strict')
  expect(workflow).toContain('hdiutil verify')
  expect(workflow).toContain('unzip -tq')
})

test('the Mac packager includes the temporary keychain password fix', () => {
  const lock = require('../../desktop-app/package-lock.json')
  const { devDependencies } = require('../../desktop-app/package.json')
  expect(lock.packages['node_modules/electron-builder'].version).toBe(devDependencies['electron-builder'])
  expect(require('semver').gte(lock.packages['node_modules/app-builder-lib'].version, '26.16.1')).toBe(true)
})
