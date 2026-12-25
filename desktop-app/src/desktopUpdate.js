const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const { pipeline } = require('node:stream/promises');

function releasePackage(data, current, platform, assetName, compareVersions) {
  const version = data?.latestVersion;
  if (typeof version !== 'string' || !/^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(version) ||
      compareVersions(current, version) >= 0 || !Array.isArray(data.updatePlatforms) ||
      !data.updatePlatforms.includes(platform)) return null;
  const name = assetName(version);
  const file = data.packages?.[name];
  if (!name || !Number.isSafeInteger(file?.size) || file.size < 1024 ||
      !/^[\da-f]{64}$/i.test(file.sha256)) return null;
  return { version, name, size: file.size, sha256: file.sha256.toLowerCase() };
}

// Electron may reject loadFile with -3 for the web navigation we just
// interrupted. Only trust the exact local document, never the error alone.
function loadUpdatePage(win, file) {
  const contents = win.webContents;
  const target = pathToFileURL(file).href;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('Update screen timed out')), 12000);
    function finish(error) {
      clearTimeout(timeout);
      contents.removeListener('did-finish-load', ready);
      contents.removeListener('did-stop-loading', ready);
      contents.removeListener('destroyed', destroyed);
      if (error) reject(error);
      else resolve();
    }
    function destroyed() { finish(new Error('Window closed')); }
    function ready() {
      if (!win.isDestroyed() && contents.getURL() === target && !contents.isLoadingMainFrame()) finish();
    }
    contents.on('did-finish-load', ready);
    contents.on('did-stop-loading', ready);
    contents.once('destroyed', destroyed);
    Promise.resolve().then(() => win.loadFile(file)).then(ready, error => {
      if (error.errno === -3 || error.code === 'ERR_ABORTED' || /\(-3\)/.test(error.message)) ready();
      else finish(error);
    });
  });
}

async function downloadFile(url, destination, file, progress, {
  request = fetch, idleMs = 30000, signal,
} = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  let timer;
  function resetDeadline() {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error('Download stalled. Please check your connection.')), idleMs);
  }
  signal?.throwIfAborted();
  signal?.addEventListener('abort', cancel, { once: true });
  let created = false;
  try {
    resetDeadline();
    let response;
    let target = new URL(url);
    for (let redirects = 0; ; redirects++) {
      if (redirects > 5 || target.protocol !== 'https:' || target.port ||
          !['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(target.hostname)) {
        throw new Error('Invalid release redirect');
      }
      response = await request(target, {
        redirect: 'manual', signal: controller.signal, headers: { 'User-Agent': 'Talio-Desktop-Updater' },
      });
      if (response.status === 200 && response.body) break;
      await response.body?.cancel();
      const next = response.headers.get('location');
      if (![301, 302, 303, 307, 308].includes(response.status) || !next) {
        throw new Error('Download failed (HTTP ' + response.status + ')');
      }
      target = new URL(next, target);
    }

    const length = response.headers.get('content-length');
    if (length && Number(length) !== file.size) throw new Error('Incorrect package size');
    const hash = createHash('sha256');
    let received = 0;
    const started = Date.now();
    let last = 0;
    const output = fs.createWriteStream(destination, { flags: 'wx', mode: 0o600 });
    output.once('open', () => { created = true; });
    await pipeline(response.body, async function* meter(chunks) {
      for await (const chunk of chunks) {
        resetDeadline();
        received += chunk.length;
        if (received > file.size) throw new Error('Incorrect package size');
        hash.update(chunk);
        const now = Date.now();
        if (now - last >= 150 || received === file.size) {
          last = now;
          progress({
            type: 'update-progress', transferred: received, total: file.size,
            percent: 100 * received / file.size,
            bytesPerSecond: received * 1000 / Math.max(1, now - started),
          });
        }
        yield chunk;
      }
    }, output, { signal: controller.signal });
    progress({ type: 'update-verifying' });
    if (received !== file.size || hash.digest('hex') !== file.sha256) {
      throw new Error('Incomplete or invalid update. Please try again.');
    }
  } catch (error) {
    if (created) await fs.promises.unlink(destination).catch(() => {});
    throw controller.signal.reason || error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    cancel();
  }
}

async function downloadUpdate(url, destination, file, progress, signal, transfer = downloadFile) {
  const { setTimeout: delay } = require('node:timers/promises');
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await transfer(url, destination, file, progress, { signal });
    } catch (error) {
      if (signal.aborted || attempt >= 3 || error.code === 'ENOSPC' || error.code === 'EACCES') throw error;
      progress({ type: 'update-retrying', attempt: attempt + 1 });
      await delay(1000 * attempt, undefined, { signal });
    }
  }
}

module.exports = { downloadFile, downloadUpdate, loadUpdatePage, releasePackage };
