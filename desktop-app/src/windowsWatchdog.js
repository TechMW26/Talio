'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const nodeNet = require('node:net');

// Main process only. The renderer can ask for the native prompt, but cannot
// grant permission, supply an executable or read either credential.
//
// The helper must outlive Talio, so it is never Talio's child: Node keeps
// non-detached children in a kill-on-close job, and Task Manager's End task
// ends a whole process tree. cmd's `start` launches it and exits at once, and
// the two talk over a private named pipe that only a helper holding this
// launch's one-time hello can join.
function createWindowsWatchdog({ resources, store, session, fetch, spawn, changed, net = nodeNet,
  random = bytes => crypto.randomBytes(bytes).toString('hex'), comspec = process.env.ComSpec || 'cmd.exe' }) {
  const key = 'windowsWatchdogLoginV1';
  // Set once this computer has run the helper for a required employee.
  // Talio then offers no Quit; a later pairing answer of "not required" clears it.
  const requiredKey = 'windowsWatchdogRequiredV1';
  let worker, starting, login, restart, wanted = false, ready = false, retryAt = 0;

  // One launch: a pipe server that accepts exactly one authenticated helper.
  function launch(code) {
    const name = '\\\\.\\pipe\\talio-watchdog-' + random(12);
    const hello = random(24);
    const link = { server: net.createServer(), socket: null, failed: false, closed: false, listeners: {} };
    link.on = (event, fn) => { link.listeners[event] = fn; return link; };
    const emit = (event, value) => { const fn = link.listeners[event]; if (fn) fn(value); };
    const close = () => {
      if (link.closed) return;
      link.closed = true;
      clearTimeout(link.timer);
      try { link.server.close(); } catch { /* already closed */ }
      emit('close', link.failed ? 2 : null);
    };
    link.stop = () => {
      link.listeners = {};
      clearTimeout(link.timer);
      try { link.server.close(); } catch { /* already closed */ }
      if (link.socket && !link.socket.destroyed) link.socket.end('STOP\n');
      link.closed = true;
    };
    link.server.on('connection', socket => {
      if (link.socket || link.closed) { socket.destroy(); return; }
      let buffer = '', joined = false;
      socket.setEncoding('utf8');
      socket.on('error', () => {});
      socket.on('data', chunk => {
        buffer += chunk;
        if (buffer.length > 4096) { socket.destroy(); return; }
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (!joined) {
            if (line !== 'HELLO ' + hello || link.socket) { socket.destroy(); return; }
            joined = true;
            link.socket = socket;
            try { link.server.close(); } catch { /* already closed */ }
            clearTimeout(link.timer);
            socket.on('close', close);
            socket.write(code + '\n');
          } else if (line === 'READY') emit('ready');
          else if (line === 'FAILED' || line === 'INVALID') link.failed = true;
        }
      });
    });
    link.server.on('error', close);
    link.server.listen(name, () => {
      if (link.closed) return;
      const exe = path.join(resources, 'Talio Watchdog.exe');
      try {
        const starter = spawn(comspec, ['/d', '/s', '/c', '"start "" "' + exe + '" --pipe ' + name.slice(9) + ' --hello ' + hello + '"'], {
          detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
        });
        starter.on?.('error', () => { link.failed = true; close(); });
        starter.unref?.();
      } catch { link.failed = true; close(); }
    });
    // A helper that never joins (blocked or missing) counts as a closed one.
    link.timer = setTimeout(() => { link.failed = true; close(); }, 15000);
    link.timer.unref?.();
    return link;
  }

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
    child?.stop();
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
      const child = worker = launch(data.code);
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
      child.on('close', exit);
      child.on('ready', () => {
        if (worker !== child || ready) return;
        ready = true;
        changed();
      });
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
