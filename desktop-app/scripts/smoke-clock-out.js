'use strict';

// Run with Electron against a temporary profile. Never starts Talio or sends an attendance event.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { showClockOutDialog } = require('../src/clockOutDialog');

app.setPath('userData', fs.mkdtempSync(path.join(app.getPath('temp'), 'talio-dialog-')));
app.on('window-all-closed', () => {});
const timeout = setTimeout(() => app.exit(1), 45000);
app.whenReady().then(async () => {
  const active = { monitored: true, willClockOut: true };
  const idle = { monitored: false };
  const other = { monitored: true, willClockOut: false };
  for (const [preview, choice, expected, copy] of [
    [active, 'stay', 0, 'QUITTING TALIO WILL MARK YOU AS ABSENT.'],
    [active, 'clock-out', 1, 'QUITTING TALIO WILL MARK YOU AS ABSENT.'],
    [idle, 'quit', 1, 'QUITTING TALIO DURING A SHIFT CAN MARK YOU AS ABSENT.'],
    [idle, 'close', 0, 'You’re not clocked in.'],
    [other, 'escape', 0, 'Another desktop is active.'],
    [undefined, 'stay', 0, 'Attendance unavailable.'],
  ]) {
    const result = showClockOutDialog(null, preview);
    const [win] = BrowserWindow.getAllWindows();
    await new Promise(resolve => win.once('show', resolve));
    assert.equal(await win.webContents.executeJavaScript('document.activeElement.value'), 'stay');
    assert.ok((await win.webContents.executeJavaScript('document.body.innerText')).includes(copy));
    assert.equal(await win.webContents.executeJavaScript('document.getElementById("confirm").textContent'),
      preview === active ? 'CLOCK OUT' : 'QUIT TALIO');
    assert.equal(await win.webContents.executeJavaScript('getComputedStyle(document.getElementById("confirm")).backgroundColor'),
      'rgb(199, 31, 50)');
    assert.ok(await win.webContents.executeJavaScript('document.body.scrollHeight <= innerHeight'));
    if (process.env.TALIO_DIALOG_PREVIEW) {
      const capture = await win.webContents.capturePage();
      fs.writeFileSync(path.join(process.env.TALIO_DIALOG_PREVIEW, choice + '.png'), capture.toPNG());
    }
    if (choice === 'close') win.close();
    else if (choice === 'escape') win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    else await win.webContents.executeJavaScript('setTimeout(() => document.querySelector("button[value=' + choice + ']").click(), 20); true');
    assert.equal((await result).response, expected);
    console.log('Verified', choice);
  }
  clearTimeout(timeout);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
