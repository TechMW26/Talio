'use strict';
// Windows CI only: launch the packaged Watchdog the way Talio does and prove it
// joins Talio's private pipe and runs outside Talio's process tree (so End task
// on Talio cannot take it down).
const assert = require('node:assert');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { createWindowsWatchdog } = require('../src/windowsWatchdog');

if (process.platform !== 'win32') {
  console.log('Watchdog link test skipped on this platform.');
  process.exit(0);
}

const resources = path.join(__dirname, '..', 'dist', 'win-unpacked', 'resources');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const alive = pid => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

// A fake ticket cannot pair, so the helper lives only a second or two. Watch for
// it from one warm PowerShell loop started before the launch.
function watchForHelper() {
  const script = [
    "$deadline = (Get-Date).AddSeconds(60)",
    "Write-Output 'WATCHING'",
    "while ((Get-Date) -lt $deadline) {",
    "  $p = Get-CimInstance Win32_Process -Filter \"Name='Talio Watchdog.exe'\" | Where-Object ExecutablePath -like '*win-unpacked*' | Select-Object -First 1",
    "  if ($p) { Write-Output ('FOUND ' + $p.ProcessId + ' ' + $p.ParentProcessId); break }",
    "  Start-Sleep -Milliseconds 50",
    "}",
    "Write-Output 'DONE'",
  ].join('\n');
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  let text = '';
  const lines = new Promise(resolve => child.on('close', () => resolve(text)));
  const watching = new Promise(resolve => child.stdout.on('data', chunk => {
    text += chunk;
    if (text.includes('WATCHING')) resolve();
  }));
  return { watching, lines };
}

(async () => {
  let joined = 0, changes = 0;
  const countingNet = { createServer: () => net.createServer().on('connection', () => { joined++; }) };
  const watcher = watchForHelper();
  await watcher.watching;
  const watchdog = createWindowsWatchdog({
    resources, store: new Map(), spawn, net: countingNet,
    session: () => ({ login: 'ci', token: 'ci' }),
    fetch: async () => ({ ok: true, json: async () => ({ required: true, desktop: true, code: 'ci.' + 'A'.repeat(43) }) }),
    changed: () => { changes++; },
  });
  await watchdog.connect(true);
  const output = await watcher.lines;
  const found = /FOUND (\d+) (\d+)/.exec(output);
  assert(found, 'The bundled Watchdog was not seen running (joined pipe: ' + joined + ', closes: ' + changes + '). Watcher: ' + output.trim());
  const pid = Number(found[1]), parent = Number(found[2]);
  assert.notStrictEqual(parent, process.pid, 'Watchdog must not be a child of Talio');
  console.log('Watchdog ' + pid + ' started by launcher ' + parent + ', not by Talio ' + process.pid);
  for (let i = 0; i < 50 && alive(parent); i++) await sleep(100);
  assert(!alive(parent), 'The short-lived launcher must exit, leaving Watchdog outside Talio');
  for (let i = 0; i < 300 && changes === 0; i++) await sleep(100);
  assert(joined >= 1, 'Watchdog never joined the private pipe');
  assert(changes >= 1, 'Talio did not see the helper close');
  watchdog.stop();
  console.log('Watchdog link verified: launch outside Talio, private pipe, failure report and close');
  process.exit(0);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
