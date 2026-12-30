'use strict';

// Run with Electron against a temporary profile. Never starts Talio or sends an attendance event.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { showClockOutDialog } = require('../src/clockOutDialog');

app.setPath('userData', fs.mkdtempSync(path.join(app.getPath('temp'), 'talio-dialog-')));
app.on('window-all-closed', () => {});
const timeout = setTimeout(() => app.exit(1), 15000);
app.whenReady().then(async () => {
  for (const [choice, expected] of [['stay', 0], ['clock-out', 1], ['close', 0]]) {
    const result = showClockOutDialog(null);
    const [win] = BrowserWindow.getAllWindows();
    await new Promise(resolve => win.once('show', resolve));
    assert.equal(await win.webContents.executeJavaScript('document.activeElement.value'), 'stay');
    if (choice === 'close') win.close();
    else await win.webContents.executeJavaScript('setTimeout(() => document.querySelector("button[value=' + choice + ']").click(), 20); true');
    assert.equal((await result).response, expected);
    console.log('Verified', choice);
  }
  clearTimeout(timeout);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
