'use strict';

const path = require('node:path');

// Main process only. The renderer can ask for the native prompt, but cannot
// grant permission, supply an executable or read either credential.
function createWindowsWatchdog({ resources, store, session, fetch, spawn, changed }) {
  const key = 'windowsWatchdogLoginV1';
  let worker, starting, login, stopped = false, ready = false, retryAt = 0;

  function stop(revoke = false) {
    if (revoke) store.delete(key);
    starting?.abort();
    starting = null;
    const child = worker;
    worker = null;
    ready = false;
    login = null;
    stopped = false;
    retryAt = 0;
    if (child?.stdin.writable) child.stdin.end('STOP\n');
  }

  async function connect(allow = false) {
    const auth = { ...session() };
    if (!auth?.login || !auth.token) return;
    if (login !== auth.login) {
      stop();
      login = auth.login;
    }
    if (allow) {
      store.set(key, login);
      stopped = false;
      retryAt = 0;
    }
    if (store.get(key) !== login || stopped || worker || starting || Date.now() < retryAt) return;
    const request = starting = new AbortController();
    const current = () => starting === request && session()?.login === auth.login && !request.signal.aborted;
    const timeout = setTimeout(() => request.abort(), 12000);
    try {
      const response = await fetch('https://app.talio.in/api/attendance/watchdog', {
        method: 'POST', redirect: 'error', signal: request.signal,
        headers: { Authorization: 'Bearer ' + auth.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pair' }),
      });
      if (!response.ok || !current()) return;
      const data = await response.json();
      if (!current() || !data.required || !data.desktop || typeof data.code !== 'string' ||
          data.code.length > 1024 || !/^[\w-]+\.[\w-]{43}$/.test(data.code)) return;
      const child = worker = spawn(path.join(resources, 'Talio Watchdog.exe'), [], {
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      const exit = code => {
        if (worker !== child) return;
        worker = null;
        ready = false;
        // A user choosing Stop and exit must be respected. Only a failed
        // network pairing retries on a subsequent authenticated status check.
        stopped = code !== 2;
        retryAt = Date.now() + 15000;
        changed();
      };
      child.once('error', () => exit(null));
      child.once('close', exit);
      let output = '';
      child.stdout.on('data', chunk => {
        if (worker !== child || ready || output.length > 8) return;
        output += chunk;
        if (output.trim() === 'READY') { ready = true; changed(); }
      });
      child.stdin.on('error', () => exit(null));
      child.stdin.write(data.code + '\n');
    } catch {
      // Do not log bearer tokens or pair responses. Status remains unverified.
    } finally {
      clearTimeout(timeout);
      if (starting === request) {
        starting = null;
        retryAt = Date.now() + 15000;
      }
    }
  }

  return { connect, stop, status: () => {
    if (!login || store.get(key) !== login) return 'legacy';
    return ready ? 'running' : stopped ? 'stopped' : 'connecting';
  } };
}

module.exports = { createWindowsWatchdog };
