'use strict';

const { BrowserWindow, dialog } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Local, script-free dialog: no access to the app's preload or remote pages.
async function showClockOutDialog(parent) {
  const file = path.join(__dirname, 'clockOutDialog.html');
  const url = pathToFileURL(file).href;
  const attach = parent && !parent.isDestroyed() && parent.isVisible() && !parent.isMinimized();
  const win = new BrowserWindow({
    ...(attach ? { parent, modal: true } : {}),
    width: 410, height: 234, useContentSize: true, show: false, resizable: false,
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
    if (page.getURL() === url && event.url === url + '?choice=clock-out') response = 1;
    close();
  });
  try {
    await win.loadFile(file);
    if (!win.isDestroyed()) win.show();
    return closed;
  } catch {
    if (win.isDestroyed()) return closed;
    close();
    return dialog.showMessageBox({
      type: 'warning', message: 'QUITTING TALIO WILL MARK YOU AS ABSENT.',
      buttons: ['Keep running', 'CLOCK OUT'], defaultId: 0, cancelId: 0,
    });
  }
}

module.exports = { showClockOutDialog };
