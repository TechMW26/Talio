'use strict';
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');

// One isolated, serialized native helper per task. No HTTP port or credentials.
// Never replay an input after a timeout, crash, or malformed reply.
function createControlTransport(command, args = [], spawnProcess = spawn) {
  let child, pending, buffer = '', bytes = 0, stopped = false;
  let decoder = new StringDecoder('utf8');
  const stop = () => {
    stopped = true;
    const old = child; child = null; buffer = ''; bytes = 0; decoder = new StringDecoder('utf8');
    if (pending) { clearTimeout(pending.timer); pending.reject(Object.assign(new Error('Native input interrupted; outcome uncertain.'), { uncertain: true })); pending = null; }
    old?.kill();
  };
  function start() {
    const process = spawnProcess(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    child = process;
    process.stderr.on('data', () => {}); // Never log UI contents.
    process.on('error', () => { if (child === process) stop(); });
    process.stdin.on('error', () => { if (child === process) stop(); });
    process.on('exit', () => { if (child === process) stop(); });
    process.stdout.on('data', chunk => {
      if (child !== process) return;
      bytes += Buffer.byteLength(chunk);
      if (!pending || bytes > pending.maxReplyBytes) { stop(); return; }
      buffer += typeof chunk === 'string' ? chunk : decoder.write(chunk);
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      if (buffer.length || decoder.lastNeed) { stop(); return; }
      try {
        const value = JSON.parse(line);
        if (typeof value.success !== 'boolean') throw new Error('Invalid native reply');
        const done = pending; pending = null; bytes = 0; clearTimeout(done.timer); done.resolve(value);
      } catch { stop(); }
    });
  }
  return {
    // Load the executable only. No command, screen read or input before begin.
    warm() { if (!child && !stopped) start(); },
    get available() { return !stopped },
    async request(action) {
      if (stopped) throw new Error('Native desktop session stopped.');
      if (pending) throw new Error('A native input is already running.');
      const frame = JSON.stringify(action) + '\n';
      if (Buffer.byteLength(frame) > 10000) throw new Error('Native input exceeds the helper limit.');
      if (!child) start();
      return new Promise((resolve, reject) => {
        pending = { resolve, reject, maxReplyBytes: action.type === 'capture' ? 2000000 : 100000, timer: setTimeout(stop, 12000) };
        const activeChild = child;
        try { activeChild.stdin.write(frame, error => { if (error && child === activeChild) stop(); }); } catch { stop(); }
      });
    },
    stop,
  };
}
module.exports = { createControlTransport };
