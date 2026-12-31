'use strict'

// Disposable GitHub Windows runner only. Exercise the packaged GUI helper,
// redirected pipes, process exit, real NSIS installer and verified relaunch.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { handoffWindowsUpdate, prepareWindowsUpdate } = require('../src/windowsUpdate')
const { version } = require('../package.json')

async function run() {
  assert.equal(process.platform, 'win32')
  assert.equal(process.env.GITHUB_ACTIONS, 'true')
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
  const installed = path.join(process.env.ProgramFiles, 'Talio', 'Talio.exe')
  const filename = 'Talio.Setup.' + version + '.exe'
  const resources = path.resolve('dist/win-unpacked/resources')

  if (process.argv[2] === 'fixture') {
    assert.equal(process.execPath.toLowerCase(), installed.toLowerCase())
    const dir = await prepareWindowsUpdate(process.env.RUNNER_TEMP, resources)
    fs.writeFileSync(process.env.TALIO_TEST_STAGE, dir, { flag: 'wx' })
    const file = path.join(dir, filename)
    fs.copyFileSync(path.resolve('dist', filename), file, fs.constants.COPYFILE_EXCL)
    const sha256 = createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    const signal = new AbortController().signal
    await assert.rejects(handoffWindowsUpdate(dir, { version, sha256: '0'.repeat(64) },
      () => { throw Error('Accepted invalid checksum') }, signal), /could not prepare/)
    console.log('Helper rejected a mismatched installer checksum')
    await handoffWindowsUpdate(dir, { version, sha256 }, () => console.log('Installer ready'), signal)
    return
  }

  // Never overwrite an existing installation. The fixture is a standalone Node
  // process at the normal per-machine path, with no Talio user profile.
  fs.mkdirSync(path.dirname(installed))
  fs.copyFileSync(process.execPath, installed, fs.constants.COPYFILE_EXCL)
  process.env.TALIO_TEST_STAGE = path.join(process.env.RUNNER_TEMP, 'talio-setup-test.txt')
  execFileSync(installed, [__filename, 'fixture'], { stdio: 'inherit', timeout: 80000 })
  const log = path.join(fs.readFileSync(process.env.TALIO_TEST_STAGE, 'utf8'), 'setup.log')
  const check = [
    '$app = Join-Path $env:ProgramFiles "Talio\\Talio.exe"',
    'if (!(Test-Path -LiteralPath $app)) { exit 1 }',
    '$info = (Get-Item -LiteralPath $app).VersionInfo',
    // Electron Builder writes a fourth numeric CI revision into the PE.
    'if ((@($info.ProductMajorPart, $info.ProductMinorPart, $info.ProductBuildPart) -join ".") -ne "' + version + '") { exit 1 }',
    'if (!(Get-Process -Name Talio -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $app })) { exit 1 }',
    'Write-Output "Verified installed and running Talio $($info.ProductVersion)"',
  ].join('; ')
  for (let i = 0; i < 40; i++) {
    await delay(1500)
    try {
      const running = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', check],
        { encoding: 'utf8', timeout: 10000 }).trim()
      const trace = fs.readFileSync(log, 'utf8')
      assert.match(trace, /Setup exited: 0/)
      assert.match(trace, /Started Talio: \d+/)
      const helper = path.join(path.dirname(installed), 'resources', 'Talio Watchdog.exe')
      assert.deepEqual(fs.readFileSync(helper), fs.readFileSync(path.join(resources, 'Talio Watchdog.exe')))
      const output = execFileSync(helper, [], { input: 'invalid\n', encoding: 'utf8', timeout: 8000 })
      assert.equal(output.trim(), 'INVALID')
      console.log('Verified installed Watchdog matches package and rejects an invalid pairing over stdin')
      console.log(trace, running)
      return
    } catch { /* The fixture may be between versions. */ }
  }
  if (fs.existsSync(log)) console.log(fs.readFileSync(log, 'utf8'))
  console.log(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Get-Process Talio* | Select-Object Name,Path,MainWindowTitle; Get-ChildItem "$env:ProgramFiles\\Talio*" -Recurse -Filter Talio.exe | Select-Object FullName,VersionInfo'],
  { encoding: 'utf8' }))
  throw Error('Windows setup or automatic relaunch did not finish')
}

run().catch(error => { console.error(error); process.exitCode = 1 })
