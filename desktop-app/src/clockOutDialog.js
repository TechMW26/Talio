'use strict';

const { BrowserWindow, dialog } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function quitPrompt(preview) {
  if (preview?.monitored && preview.willClockOut === true) {
    return { message: 'QUITTING TALIO WILL MARK YOU AS ABSENT.', detail: '', action: 'CLOCK OUT' };
  }
  if (preview?.monitored === false) {
    return {
      message: 'QUITTING TALIO DURING A SHIFT CAN MARK YOU AS ABSENT.',
      detail: 'You’re not clocked in. You can quit now.',
      action: 'QUIT TALIO',
    };
  }
  const detail = preview?.monitored && preview.willClockOut === false
    ? 'Another desktop is active. You’ll stay clocked in.'
    : 'Attendance unavailable. Quitting your last desktop may clock you out.';
  return { message: 'Quit Talio?', detail, action: 'QUIT TALIO' };
}

// Use the same sandboxed local window for every attendance state, including
// when the main window is hidden in the Windows system tray.
async function showClockOutDialog(parent, preview) {
  const prompt = quitPrompt(preview);
  const choice = prompt.action === 'CLOCK OUT' ? 'clock-out' : 'quit';
  const file = path.join(__dirname, 'clockOutDialog.html');
  const url = pathToFileURL(file).href;
  const attach = parent && !parent.isDestroyed() && parent.isVisible() && !parent.isMinimized();
  const win = new BrowserWindow({
    ...(attach ? { parent, modal: true } : {}),
    width: 410, height: prompt.detail ? 264 : 234, useContentSize: true, show: false, resizable: false,
    autoHideMenuBar: true, minimizable: false, maximizable: false, title: 'Talio',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  let response = 0;
  const closed = new Promise(resolve => win.once('closed', () => resolve({ response })));
  const close = () => { if (!win.isDestroyed()) win.destroy(); };
  const page = win.webContents;
  page.setWindowOpenHandler(() => ({ action: 'deny' }));
  page.once('render-process-gone', close);
  page.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') close();
  });
  page.on('will-navigate', event => {
    event.preventDefault();
    if (page.getURL() === url && event.url === url + '?choice=' + choice) response = 1;
    close();
  });
  try {
    await win.loadFile(file);
    if (win.isDestroyed()) return closed;
    // Only local, fixed copy goes into the isolated page, never server text.
    await page.executeJavaScript(`
      document.getElementById('warning').textContent = ${JSON.stringify(prompt.message)};
      document.getElementById('detail').textContent = ${JSON.stringify(prompt.detail)};
      document.getElementById('confirm').textContent = ${JSON.stringify(prompt.action)};
      document.getElementById('confirm').value = ${JSON.stringify(choice)};
      document.querySelector('[autofocus]').focus();
    `);
    if (!win.isDestroyed()) win.show();
    return closed;
  } catch {
    if (win.isDestroyed()) return closed;
    close();
    return dialog.showMessageBox({
      type: 'warning', message: prompt.message, detail: prompt.detail,
      buttons: ['Keep running', prompt.action], defaultId: 0, cancelId: 0, noLink: true,
    });
  }
}

module.exports = { showClockOutDialog };
