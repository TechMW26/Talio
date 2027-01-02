'use strict';

const path = require('node:path');

// Main process only. The renderer can ask for the native prompt, but cannot
// grant permission, supply an executable or read either credential.
function createWindowsWatchdog({ resources, store, session, fetch, spawn, changed }) {
  const key = 'windowsWatchdogLoginV1';
  // Set once this computer has run the helper for a required employee.
  // Talio then offers no Quit; a later pairing answer of "not required" clears it.
  const requiredKey = 'windowsWatchdogRequiredV1';
  let worker, starting, login, restart, wanted = false, ready = false, retryAt = 0;

  function stop(revoke = false) {
    if (revoke) store.delete(key);
    starting?.abort();
    starting = null;
    clearTimeout(restart);
    restart = null;
    wanted = false;
    const child = worker;
    worker = null;
    ready = false;
    login = null;
    retryAt = 0;
    if (child?.stdin.writable) child.stdin.end('STOP\n');
  }

  // Whoever closes the helper, Talio starts it again while this login keeps
  // recovery on. Only stop() (quit, sign-out, revocation) ends it.
  function relaunch(delay) {
    clearTimeout(restart);
    retryAt = Date.now() + delay;
    restart = setTimeout(() => { restart = null; void connect(); }, delay);
    restart.unref?.();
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
      retryAt = 0;
    }
    if (store.get(key) !== login || worker || starting || Date.now() < retryAt) return;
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
      if (current() && data?.required === false) store.delete(requiredKey);
      if (!current() || !data.required || !data.desktop || typeof data.code !== 'string' ||
          data.code.length > 1024 || !/^[\w-]+\.[\w-]{43}$/.test(data.code)) return;
      const child = worker = spawn(path.join(resources, 'Talio Watchdog.exe'), [], {
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      wanted = true;
      store.set(requiredKey, true);
      const exit = code => {
        if (worker !== child) return;
        const wasReady = ready;
        worker = null;
        ready = false;
        // A closed or killed helper returns within a second. A failed pairing
        // (exit code 2) backs off so an outage does not flood the server.
        relaunch(code === 2 ? 15000 : wasReady ? 1000 : 3000);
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
        if (worker) retryAt = Date.now() + 15000;
        else if (wanted && store.get(key) === login) relaunch(15000);
        else retryAt = Date.now() + 15000;
      }
    }
  }

  return { connect, stop, required: () => store.get(requiredKey) === true, status: () => {
    if (!login || store.get(key) !== login) return 'legacy';
    return ready ? 'running' : 'connecting';
  } };
}

module.exports = { createWindowsWatchdog };
