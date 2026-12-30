'use strict';

// Runs in the main process, independent of renderer visibility and browser presence.
function createDesktopSession({ baseUrl, sessionId, platform, fetch, onStatus, store, askForceQuit, onConfirmation, onReveal }) {
  let active = null;
  let timer = null;
  let status = 'Signed out';
  const markerKey = 'desktopRecoveryId';
  // Read once per process, never on ordinary heartbeat retries or token refresh.
  let previousRecoveryId = store?.get(markerKey);
  if (typeof previousRecoveryId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(previousRecoveryId)) {
    previousRecoveryId = undefined;
  }

  function clearMarker() {
    previousRecoveryId = undefined;
    if (store?.get(markerKey)) store.delete(markerKey);
  }

  function update(label) {
    if (status === label) return;
    status = label;
    onStatus(label);
  }

  async function send(session, action, incidentId, expectedClockOut) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    session.controller = controller;
    try {
      const response = await fetch(baseUrl + '/api/attendance/desktop-session', {
        method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, action, platform, attendanceId: session.attendanceId, expectedClockOut,
          unavailable: action === 'heartbeat' && session.paused ? true : undefined,
          previousRecoveryId: action === 'heartbeat' ? previousRecoveryId : undefined, incidentId }),
      });
      if (response.status === 409 && action === 'quit') throw new Error('Shift changed');
      if (!response.ok) throw new Error('Desktop service unavailable');
      const result = await response.json();
      if (active !== session || typeof result.monitored !== 'boolean' || (result.monitored && !result.attendanceId)) {
        throw new Error('Invalid desktop session');
      }
      session.attendanceId = result.attendanceId;
      if (!result.monitored) clearMarker();
      else if (action === 'heartbeat' && !session.paused) {
        const recovered = previousRecoveryId && result.interruption?.id === previousRecoveryId;
        previousRecoveryId = undefined;
        if (result.recoveryId && store && store.get(markerKey) !== result.recoveryId) {
          store.set(markerKey, result.recoveryId);
        }
        if (recovered && askForceQuit) void review(session, result.interruption);
        if (result.revealDesktop === true && !recovered) {
          try { onReveal?.(); } catch { /* Window activation is best-effort. */ }
        }
      }
      update(result.monitored ? 'Connected • shift active' : 'Connected • off shift');
      return result;
    } finally {
      clearTimeout(timeout);
      session.controller = null;
    }
  }

  // Do not block heartbeats while the native dialog is open. A late reply
  // must never be submitted on another account or another attendance record.
  async function review(session, prompt) {
    const shift = session.attendanceId;
    const current = () => active === session && !session.paused && session.attendanceId === shift;
    try {
      if (await askForceQuit(prompt) !== true) return;
      await session.pending;
      if (!current()) return;
      session.pending = send(session, 'confirm-force-quit', prompt.id)
        .finally(() => { session.pending = null; });
      const result = await session.pending;
      if (active === session) onConfirmation?.(result);
    } catch {
      if (current()) onConfirmation?.(null);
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

  function disconnect() {
    clearInterval(timer);
    active?.controller?.abort();
    active = null;
  }

  function stop() {
    disconnect();
    clearMarker();
    update('Signed out');
  }

  function start(token, accountId) {
    if (active?.token === token) return;
    // Refreshing credentials isn't a clean shutdown. Keep the last durable
    // marker until a new pulse succeeds, and retry unacknowledged recovery.
    if (active && accountId && active.accountId === accountId) disconnect();
    else if (active) stop();
    active = { token, accountId };
    update('Connecting…');
    timer = setInterval(pulse, 60000);
    return pulse();
  }

  function resume() {
    if (active) active.paused = false;
    return pulse();
  }

  async function pause(action, preview) {
    const session = active;
    clearMarker();
    if (!session) return;
    session.paused = true;
    await session.pending;
    if (session !== active || !session.paused) return;
    if (action === 'quit' || !session.attendanceId) {
      // Recheck even if the employee clocked in between two periodic heartbeats.
      const result = await send(session, 'heartbeat');
      if (preview && (result.attendanceId !== preview.attendanceId || result.willClockOut !== preview.willClockOut)) {
        throw new Error('Shift changed');
      }
      if (active !== session || !session.paused || !result.monitored) return result;
    }
    if (session.attendanceId) return send(session, action, undefined, preview?.willClockOut);
  }

  return { start, stop, pulse, resume, pause, status: () => status };
}

module.exports = { createDesktopSession };
