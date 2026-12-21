'use strict';

// Runs in the main process, independent of renderer visibility and browser presence.
function createDesktopSession({ baseUrl, sessionId, platform, fetch, onStatus }) {
  let active = null;
  let timer = null;
  let status = 'Signed out';

  function update(label) {
    if (status === label) return;
    status = label;
    onStatus(label);
  }

  async function send(session, action) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    session.controller = controller;
    try {
      const response = await fetch(baseUrl + '/api/attendance/desktop-session', {
        method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, action, platform, attendanceId: session.attendanceId }),
      });
      if (!response.ok) throw new Error('Desktop service unavailable');
      const result = await response.json();
      if (active !== session || typeof result.monitored !== 'boolean' || (result.monitored && !result.attendanceId)) {
        throw new Error('Invalid desktop session');
      }
      session.attendanceId = result.attendanceId;
      update(result.monitored ? 'Connected • shift active' : 'Connected • off shift');
      return result;
    } finally {
      clearTimeout(timeout);
      session.controller = null;
    }
  }

  function pulse() {
    const session = active;
    if (!session || session.paused || session.pending) return session?.pending;
    session.pending = send(session, 'heartbeat')
      .catch(() => { if (active === session) update('Disconnected • retrying'); })
      .finally(() => { session.pending = null; });
    return session.pending;
  }

  function stop() {
    clearInterval(timer);
    active?.controller?.abort();
    active = null;
    update('Signed out');
  }

  function start(token) {
    if (active?.token === token) return;
    stop();
    active = { token };
    update('Connecting…');
    timer = setInterval(pulse, 60000);
    return pulse();
  }

  function resume() {
    if (active) active.paused = false;
    return pulse();
  }

  async function pause(action) {
    const session = active;
    if (!session) return;
    session.paused = true;
    await session.pending;
    if (session !== active || !session.paused) return;
    if (action === 'quit') {
      // Recheck even if the employee clocked in between two periodic heartbeats.
      const result = await send(session, 'heartbeat');
      if (!result.monitored) return result;
    }
    if (session.attendanceId) return send(session, action);
  }

  return { start, stop, pulse, resume, pause, status: () => status };
}

module.exports = { createDesktopSession };
