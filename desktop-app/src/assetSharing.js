const { BrowserWindow, dialog } = require('electron');

// Consent is local to this session. No renderer IPC can grant it or
// suppress the indicator; closing the indicator ends sharing.
async function showAssetSharing({ parent, signal, stop }) {
  if (signal.aborted || !parent || parent.isDestroyed()) return null;
  const { response } = await dialog.showMessageBox(parent, {
    type: 'question',
    signal,
    title: 'Talio · Company laptop',
    message: 'Allow screenshots while clocked out?',
    detail: 'Your organisation will receive screenshots of your primary screen every 4 minutes for up to one hour during office hours. They may include personal content and be analysed in Productivity. You can stop at any time. This does not change your attendance.',
    buttons: ['Not now', 'Allow for 1 hour'], defaultId: 0, cancelId: 0,
  });
  if (response !== 1 || signal.aborted || parent.isDestroyed()) return null;
  const bar = new BrowserWindow({
    width: 338, height: 52, frame: false, resizable: false, minimizable: false,
    alwaysOnTop: true, show: false, backgroundColor: '#18181b',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  const close = () => { if (!bar.isDestroyed()) bar.destroy(); };
  signal.addEventListener('abort', close, { once: true });
  parent.once('closed', stop);
  bar.once('closed', () => parent.removeListener('closed', stop));
  bar.once('closed', stop);
  bar.once('hide', stop);
  bar.once('unresponsive', stop);
  bar.webContents.once('render-process-gone', stop);
  bar.webContents.on('will-navigate', event => event.preventDefault());
  bar.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    await bar.loadFile(require('path').join(__dirname, 'assetSharing.html'));
    if (signal.aborted) return null;
    bar.showInactive();
    return () => !bar.isDestroyed() && bar.isVisible() && !bar.isMinimized() && bar.isAlwaysOnTop();
  } catch {
    close();
    return null;
  }
}

module.exports = { showAssetSharing };
