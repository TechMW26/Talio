'use strict';
// Windows CI only: launch the packaged Watchdog the way Talio does and prove it
// runs outside Talio's process tree (so End task on Talio cannot take it down)
// and talks over the private pipe.
const assert = require('node:assert');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { createWindowsWatchdog } = require('../src/windowsWatchdog');

if (process.platform !== 'win32') {
  console.log('Watchdog link test skipped on this platform.');
  process.exit(0);
}

const resources = path.join(__dirname, '..', 'dist', 'win-unpacked', 'resources');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const helpers = () => {
  const out = execFileSync('powershell', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_Process -Filter \"Name='Talio Watchdog.exe'\" | Select-Object ProcessId, ParentProcessId | ConvertTo-Csv -NoTypeInformation"]).toString().trim();
  return out.split(/\r?\n/).slice(1).filter(Boolean).map(line => line.replace(/"/g, '').split(',').map(Number));
};
const alive = pid => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

(async () => {
  let changes = 0;
  const watchdog = createWindowsWatchdog({
    resources, store: new Map(), spawn,
    session: () => ({ login: 'ci', token: 'ci' }),
    fetch: async () => ({ ok: true, json: async () => ({ required: true, desktop: true, code: 'ci.' + 'A'.repeat(43) }) }),
    changed: () => { changes++; },
  });
  await watchdog.connect(true);
  let found;
  for (let i = 0; i < 60 && !found; i++) {
    await sleep(100);
    found = helpers()[0];
  }
  assert(found, 'The bundled Watchdog did not start');
  const [pid, parent] = found;
  assert.notStrictEqual(parent, process.pid, 'Watchdog must not be a child of Talio');
  assert(!alive(parent), 'Watchdog must be detached from its short-lived launcher');
  console.log('Watchdog ' + pid + ' runs outside Talio (launcher ' + parent + ' has exited)');
  // A fake ticket cannot pair: the helper reports the failure over the pipe and exits.
  for (let i = 0; i < 300 && alive(pid); i++) await sleep(100);
  assert(!alive(pid), 'Watchdog did not exit after a failed pairing');
  assert(changes >= 1, 'Talio did not see the helper close');
  watchdog.stop();
  console.log('Watchdog link verified: launch, private pipe, failure report and close');
  process.exit(0);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
