'use strict';

// Electron gives this helper a private lifecycle channel. A clean shutdown
// explicitly disarms it; only an unexpected disconnect gets one restart.
// The main process owns the rolling crash budget and the tray preference.
function watchParent(parent, spawn) {
  if (!parent.connected) return;
  let armed = true;
  parent.on('message', message => {
    if (message !== 'stop') return;
    armed = false;
    if (parent.connected) parent.disconnect();
  });
  parent.once('disconnect', () => {
    if (!armed) return;
    const env = { ...parent.env };
    // Only the helper runs as Node. Relaunch the packaged GUI, not app.asar.
    delete env.ELECTRON_RUN_AS_NODE;
    const target = parent.platform === 'linux' && env.APPIMAGE || parent.execPath;
    const child = spawn(target, [], { stdio: 'ignore', env });
    child.once('error', () => { parent.exitCode = 1; });
    child.unref();
  });
}

if (require.main === module) watchParent(process, require('node:child_process').spawn);
module.exports = { watchParent };
