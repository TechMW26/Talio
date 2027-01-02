'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');

// The helper acknowledges a pinned process HANDLE and a read-locked, verified
// installer before we close any windows. No shell, script or PID polling.
function handoffWindowsUpdate(directory, release, onReady, signal, launch = spawn) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const child = launch(path.join(directory, 'TalioUpdate.exe'), [
      String(process.pid), release.version, release.sha256,
    ], { cwd: directory, detached: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let settled = false;
    let message = '';
    const timeout = setTimeout(() => fail(new Error('Windows setup did not respond in time.')), 30000);
    const abort = () => fail(new Error('Windows update cancelled.'));
    function complete(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      if (error) {
        child.stdin.destroy();
        reject(error);
      } else {
        child.unref();
        resolve();
      }
      child.stdout.destroy();
    }
    function fail(error) { complete(error); }
    signal.addEventListener('abort', abort, { once: true });
    child.once('error', fail);
    child.stdin.on('error', fail);
    child.stdout.on('error', fail);
    child.once('exit', () => fail(new Error('Windows could not prepare the verified installer.')));
    child.stdout.on('data', chunk => {
      if (settled) return;
      message += chunk.toString();
      if (message.length > 8) return fail(new Error('Invalid Windows setup response.'));
      if (!message.endsWith('\n')) return;
      if (message.trim() !== 'READY') return fail(new Error('Windows setup was not ready.'));
      try {
        onReady();
        child.stdin.end('INSTALL\n', complete);
      } catch (error) {
        fail(error);
      }
    });
  });
}

async function prepareWindowsUpdate(temporary, resources) {
  const directory = await fs.promises.mkdtemp(path.join(temporary, 'talio-update-'));
  await fs.promises.copyFile(path.join(resources, 'TalioUpdate.exe'),
    path.join(directory, 'TalioUpdate.exe'), fs.constants.COPYFILE_EXCL);
  return directory;
}

// True while TalioUpdate.exe is still installing a new version. The updater
// opens Talio itself when setup finishes.
function windowsUpdateRunning(run = execFile) {
  return new Promise(resolve => {
    try {
      run('tasklist.exe', ['/FI', 'IMAGENAME eq TalioUpdate.exe', '/FO', 'CSV', '/NH'],
        { windowsHide: true, timeout: 5000 }, (error, stdout) => {
          resolve(!error && /"TalioUpdate\.exe"/i.test(String(stdout)));
        });
    } catch { resolve(false); }
  });
}

module.exports = { handoffWindowsUpdate, prepareWindowsUpdate, windowsUpdateRunning };
