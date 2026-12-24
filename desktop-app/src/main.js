/**
 * Talio Desktop App v6.0.24
 * Main Electron process
 * 
 * Performance optimized for smooth rendering
 * With whitescreen recovery and network change handling
 * Desktop session monitoring, tray operation and bounded crash recovery
 */

const { app, BrowserWindow, ipcMain, Tray, Menu, Notification, shell, nativeImage, session, systemPreferences, dialog, screen, powerMonitor, desktopCapturer, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const { spawn } = require('child_process');
const Store = require('electron-store');
const AutoLaunch = require('auto-launch');
const logger = require('./logger');
const screenshotService = require('./screenshotService');
const socketHandler = require('./socketHandler');
const { inspectRendererHealth, resolveAppNavigationUrl } = require('./rendererHealth');
const { revealMiraWindow } = require('./miraWakeBridge');
const { captureMiraAppSnapshot } = require('./miraAppSnapshot');
const { createMiraDesktopScreenCapture } = require('./miraDesktopScreen');
const captureMiraDesktopScreen = createMiraDesktopScreenCapture({ desktopCapturer, screen, dialog, systemPreferences, platform: process.platform, hasDesktopConsent: () => store.get('miraDesktopConsentV1') === true });
const { pipWindowOptions, pipBounds, savedPipPoint, cameraWindowOptions } = require('./pipWindowPolicy');
const cameraNotchGeometry = require('./cameraNotchGeometry').createCameraNotchGeometry({ platform: process.platform, packaged: app.isPackaged, resourcesPath: process.resourcesPath });
const { verifyMacApp } = require('./macSigningPolicy');
let livePipWindow = null;
const performancePolicies = new WeakMap();
function performanceFor(contents) {
  if (!performancePolicies.has(contents)) performancePolicies.set(contents, require('./rendererPerformance').manageRendererPerformance(contents));
  return performancePolicies.get(contents);
}

// PERFORMANCE: Optimized GPU and rendering settings
const forceDisableGPU = process.env.TALIO_DISABLE_GPU === '1';

if (forceDisableGPU) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  logger.log('warn', 'Main', 'GPU acceleration disabled via environment flag');
}
// Chromium selects a supported GPU backend and retains its driver/crash fallback.
// Do not force a tiny V8 heap: it causes repeated GC on large dashboards. Active
// voice windows have their own background policy; other renderers may throttle.
app.on('gpu-info-update', () => logger.log('info', 'GPU', JSON.stringify(app.getGPUFeatureStatus())));

// Note: The actual fix for the "Checking session" crash loop requires
// deploying the Providers.js fix to production (app.talio.in)
// which disables AudioContext initialization for desktop apps

// Set Windows App User Model ID for proper notification grouping & taskbar identity
if (process.platform === 'win32') {
  app.setAppUserModelId('in.talio.desktop');
}

// Configuration
const DEFAULT_APP_URL = 'https://app.talio.in';
const APP_URL = (process.env.TALIO_APP_URL || DEFAULT_APP_URL).replace(/\/+$/, '');
const APP_ORIGIN = new URL(APP_URL).origin;
const APP_URL_PATTERN = APP_ORIGIN + '/*';
const LOADER_TIMEOUT_MS = 30000; // 30 seconds max loading time
const RETRY_DELAY_MS = 5000;
const MAX_LOAD_RETRIES = 3;
const MAX_CRASH_RECOVERY = 10; // Max crash recovery attempts (generous to survive network flaps)
const MIN_VERSION_CHECK_URL = APP_URL + '/api/desktop/min-version';
const UPDATE_CHECK_INTERVAL = 2 * 60 * 60 * 1000; // Check for updates every 2 hours
const GITHUB_REPO = 'TechMW26/Talio';
const GITHUB_RELEASES_URL = 'https://github.com/' + GITHUB_REPO + '/releases/download';

// Global references
let mainWindow = null;
let tray = null;
let isQuitting = false;
let loadRetries = 0;
let loadTimeout = null;
let isAuthenticated = false;
let userData = null;
let crashCount = 0;
let lastCrashTime = 0;
let confirmingQuit = false;
let windowRecreateTimer = null;
let updateCheckTimer = null;
let isLoadingApp = false; // Prevents concurrent loadApp() calls
let loaderTimer = null; // Timer for the loader → loadApp() delay (can be cancelled)
let isNavigating = false; // Single lock preventing concurrent page navigations
let navigationSafetyTimer = null; // Fallback to unlock navigation after timeout
let isDownloadingUpdate = false; // Prevents concurrent update downloads
let currentUpdateVersion = null; // Version being downloaded
let shutdownMode = null;
let shutdownCleanupCompleted = false;
let shutdownFallbackTimer = null;
let ipcHandlersRegistered = false;
let powerMonitorListenersRegistered = false;
let launchWhitescreenTimeouts = [];
let lastWhitescreenRecoveryAt = 0;

const LAUNCH_WHITESCREEN_CHECK_DELAYS_MS = [4000, 9000, 15000];
const MIN_WHITESCREEN_RECOVERY_INTERVAL = 60000;

// Persistent store
const store = new Store({ name: 'app-data' });
const desktopSessionId = store.get('desktopSessionId') || require('node:crypto').randomUUID();
const desktopSession = require('./desktopSession').createDesktopSession({
  baseUrl: APP_ORIGIN,
  sessionId: desktopSessionId,
  platform: process.platform,
  fetch: require('node-fetch'),
  onStatus: updateTrayMenu,
  store, askForceQuit, onConfirmation: showForceQuitResult,
  onReveal: revealAfterMobileCheckIn,
});
const STORED_TOKEN_EXPIRY_SKEW_MS = 60 * 1000;

function decodeJwtPayload(token) {
  if (!token || typeof token !== 'string') {
    return null;
  }

  var parts = token.split('.');
  if (parts.length < 2) {
    return null;
  }

  try {
    var base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    var padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
  } catch (error) {
    logger.log('warn', 'Main', 'Failed to decode stored auth token: ' + error.message);
    return null;
  }
}

function isStoredTokenExpired(token) {
  var payload = decodeJwtPayload(token);
  if (!payload || !payload.exp) {
    return true;
  }

  return Date.now() >= ((payload.exp * 1000) - STORED_TOKEN_EXPIRY_SKEW_MS);
}

function restoreSavedAuthentication() {
  var savedToken = store.get('authToken');
  var savedUser = store.get('userData');

  if (!savedToken || !savedUser) {
    return;
  }

  if (isStoredTokenExpired(savedToken)) {
    logger.log('warn', 'Main', 'Stored auth token expired - clearing saved session');
    handleLogout();
    return;
  }

  setTimeout(function () {
    if (!isQuitting && store.get('authToken') === savedToken && !isAuthenticated) {
      handleAuthentication({ token: savedToken, user: savedUser });
    }
  }, 2000);
}

/**
 * Get desktop sources directly from main process desktopCapturer.
 * In Electron 35+, desktopCapturer is only available in the main process.
 * Returns dataURL thumbnails for screen sharing UI.
 */
async function getDesktopSources(options) {
  const sources = await desktopCapturer.getSources(options || {
    types: ['window', 'screen'],
    thumbnailSize: { width: 320, height: 180 },
    fetchWindowIcons: true
  });
  return sources.map(function (source) {
    return {
      id: source.id,
      name: source.name,
      thumbnail: source.thumbnail.toDataURL(),
      appIcon: source.appIcon ? source.appIcon.toDataURL() : null,
      display_id: source.display_id
    };
  });
}

/**
 * Get desktop sources with JPEG buffer data for screenshot service.
 * Calls desktopCapturer.getSources() directly in the main process.
 * Returns base64-encoded JPEG thumbnails for efficient transfer.
 */
async function getDesktopSourcesWithJPEG(options) {
  const sources = await desktopCapturer.getSources(options || {
    types: ['screen'],
    thumbnailSize: { width: 1920, height: 1080 }
  });
  return sources.map(function (source) {
    return {
      id: source.id,
      name: source.name,
      display_id: source.display_id,
      thumbnailJPEG: source.thumbnail.toJPEG(80).toString('base64'),
      isEmpty: source.thumbnail.isEmpty()
    };
  });
}

// Auto-launch configuration
const autoLauncher = new AutoLaunch({
  name: 'Talio',
  path: process.platform === 'linux' && process.env.APPIMAGE || process.execPath,
  isHidden: false
});

// Track screen recording permission state for periodic checks
let screenPermissionGranted = false;
let screenPermissionCheckInterval = null;

/**
 * Check screen recording permission status (macOS only)
 * Returns: 'granted', 'denied', 'restricted', 'not-determined', or 'unsupported'
 */
function checkScreenRecordingPermission() {
  if (process.platform === 'darwin') {
    return systemPreferences.getMediaAccessStatus('screen');
  }
  // Windows/Linux: no system-level screen recording permission
  return 'granted';
}

/**
 * Native screen permission setup. Only open Settings after an explicit choice.
 */
async function promptScreenRecordingPermission(parentWindow) {
  if (process.platform !== 'darwin') return;

  var win = parentWindow || mainWindow;
  if (!win || win.isDestroyed()) return;

  var result = await dialog.showMessageBox(win, {
    type: 'warning',
    title: 'Screen Recording Permission Required',
    message: 'Talio needs Screen Recording permission to capture work activity and enable AI-powered insights.',
    detail: 'Choose Request access to use the macOS prompt. If you previously denied access, macOS may require System Settings instead. Talio cannot change OS permissions for you. Restart only if macOS asks.',
    buttons: ['Request access', 'Open System Settings', 'Not now'],
    defaultId: 0,
    cancelId: 2
  });

  if (result.response === 0) {
    try {
      // Register Talio with the OS without retaining any screenshot.
      await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false });
    } catch (error) { logger.log('warn', 'Permissions', 'Screen permission request was not granted'); }
  } else if (result.response === 1) {
    await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
  }
}

/**
 * Start periodic screen recording permission checker (macOS only).
 * Checks every 15 seconds until permission is granted, then stops.
 * When permission is newly granted, resets screenshot service error flags.
 */
function startScreenPermissionWatcher() {
  if (process.platform !== 'darwin') return;
  if (screenPermissionCheckInterval) return; // Already watching

  var status = checkScreenRecordingPermission();
  screenPermissionGranted = (status === 'granted');

  if (screenPermissionGranted) {
    logger.log('info', 'Main', 'Screen recording permission already granted — no watcher needed');
    return;
  }

  logger.log('info', 'Main', 'Starting screen permission watcher (currently: ' + status + ')');

  screenPermissionCheckInterval = setInterval(function () {
    var currentStatus = checkScreenRecordingPermission();

    if (currentStatus === 'granted' && !screenPermissionGranted) {
      screenPermissionGranted = true;
      logger.log('info', 'Main', 'Screen recording permission GRANTED — stopping watcher');

      // Reset screenshot service permission error so it can retry captures
      screenshotService.resetPermissionError();

      // Notify user
      showNotification('Permission Granted', 'Screen Recording permission has been enabled. Talio can now capture your work activity.');

      // Stop watching
      clearInterval(screenPermissionCheckInterval);
      screenPermissionCheckInterval = null;
    }
  }, 15000);
}

/**
 * Stop the screen permission watcher
 */
function stopScreenPermissionWatcher() {
  if (screenPermissionCheckInterval) {
    clearInterval(screenPermissionCheckInterval);
    screenPermissionCheckInterval = null;
  }
}

/**
 * Request all required permissions (notifications on all platforms, media on macOS)
 */
async function requestPermissions() {
  logger.log('debug', 'Main', 'Checking permissions...');

  // ── Notification permissions (all platforms) ──
  if (Notification.isSupported()) {
    logger.log('debug', 'Main', 'Notifications supported');
  } else {
    logger.log('warn', 'Main', 'Notifications not supported on this platform');
  }

  // Windows: Set up toast notifications via AppUserModelId
  if (process.platform === 'win32') {
    logger.log('debug', 'Main', 'Windows notification setup - AppUserModelId: in.talio.desktop');
    try {
      var testNotif = new Notification({
        title: 'Talio',
        body: 'Talio is ready to help you stay productive and connected with your team.',
        icon: getAppIcon(),
        silent: true
      });
      testNotif.show();
      setTimeout(function () { testNotif.close(); }, 4000);
      logger.log('info', 'Main', 'Windows notification test OK');
    } catch (e) {
      logger.log('warn', 'Main', 'Windows notification test failed: ' + e.message);
    }
  }

  // Linux: notifications via libnotify
  if (process.platform === 'linux') {
    logger.log('debug', 'Main', 'Linux notifications via libnotify');
    try {
      var testNotif = new Notification({
        title: 'Talio',
        body: 'Talio is running. You will receive work notifications here.',
        icon: getAppIcon(),
        silent: true
      });
      testNotif.show();
      setTimeout(function () { testNotif.close(); }, 4000);
    } catch (e) {
      logger.log('warn', 'Main', 'Linux notification test failed: ' + e.message);
    }
  }

  // macOS: Request media + notification permissions
  if (process.platform === 'darwin') {
    logger.log('debug', 'Main', 'Checking macOS permissions...');

    // Camera permission is requested on demand by getUserMedia after the
    // setup or requested camera/meeting use, never simply on app startup.

    // Microphone permission
    var micStatus = systemPreferences.getMediaAccessStatus('microphone');
    if (micStatus === 'not-determined') {
      logger.log('info', 'Main', 'Requesting microphone permission...');
      try {
        var micGranted = await systemPreferences.askForMediaAccess('microphone');
        logger.log('info', 'Main', 'Microphone permission: ' + (micGranted ? 'granted' : 'denied'));
      } catch (e) {
        logger.log('warn', 'Main', 'Microphone permission request failed: ' + e.message);
      }
    }

    // Accessibility permission check (needed for some screen capture features)
    var accessibilityTrusted = systemPreferences.isTrustedAccessibilityClient(false);
    if (!accessibilityTrusted) {
      logger.log('info', 'Main', 'Accessibility permission not granted — prompting');
      // Passing true shows the system prompt
      systemPreferences.isTrustedAccessibilityClient(true);
    } else {
      logger.log('debug', 'Main', 'Accessibility permission already granted');
    }

    // Screen recording permission (can only check, not request programmatically)
    var screenStatus = checkScreenRecordingPermission();
    screenPermissionGranted = (screenStatus === 'granted');

    if (!screenPermissionGranted) {
      logger.log('info', 'Main', 'Screen recording permission not granted (status: ' + screenStatus + ')');
      await promptScreenRecordingPermission(mainWindow);
      // Start watching for permission change
      startScreenPermissionWatcher();
    } else {
      logger.log('info', 'Main', 'Screen recording permission already granted');
    }

    // macOS notification permission - trigger via test notification
    try {
      var testNotif = new Notification({
        title: 'Talio',
        body: 'Talio is running. You will receive work notifications here.',
        icon: getAppIcon(),
        silent: true
      });
      testNotif.show();
      setTimeout(function () { testNotif.close(); }, 4000);
      logger.log('info', 'Main', 'macOS notification permission triggered');
    } catch (e) {
      logger.log('warn', 'Main', 'macOS notification test failed: ' + e.message);
    }
  }

  // Clear macOS dock badge on startup
  if (process.platform === 'darwin') {
    app.setBadgeCount(0);
  }
}

// Single instance lock
function revealAfterMobileCheckIn() {
  if (!isAuthenticated || isQuitting || confirmingQuit || isMaintenanceShutdownActive()) return;
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) return;
  revealMainWindow();
}

function revealMainWindow() {
  if (process.platform === 'darwin') {
    app.setActivationPolicy('regular');
    app.dock?.show();
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    recoverMainWindow();
    mainWindow.once('ready-to-show', () => { mainWindow.show(); mainWindow.focus(); });
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', function () {
    revealMainWindow();
  });
}

/**
 * Create the main application window
 */
function createWindow() {
  const windowBounds = store.get('windowBounds', { width: 1280, height: 800 });

  // Center window when no saved position or saved position is off-screen
  let windowX = windowBounds.x;
  let windowY = windowBounds.y;
  if (windowX == null || windowY == null) {
    const { width: screenW, height: screenH } = require('electron').screen.getPrimaryDisplay().workAreaSize;
    windowX = Math.round((screenW - (windowBounds.width || 1280)) / 2);
    windowY = Math.round((screenH - (windowBounds.height || 800)) / 2);
  } else {
    // Validate saved bounds are still on a visible display
    const displays = require('electron').screen.getAllDisplays();
    const isVisible = displays.some(function (d) {
      const b = d.bounds;
      return windowX >= b.x - 100 && windowX < b.x + b.width + 100 &&
        windowY >= b.y - 100 && windowY < b.y + b.height + 100;
    });
    if (!isVisible) {
      const { width: screenW, height: screenH } = require('electron').screen.getPrimaryDisplay().workAreaSize;
      windowX = Math.round((screenW - (windowBounds.width || 1280)) / 2);
      windowY = Math.round((screenH - (windowBounds.height || 800)) / 2);
    }
  }

  mainWindow = new BrowserWindow({
    width: windowBounds.width,
    height: windowBounds.height,
    x: windowX,
    y: windowY,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: !app.isPackaged,
      // Live work acquires a temporary exemption; idle hidden dashboards sleep.
      backgroundThrottling: true,
      // PERFORMANCE: Spellcheck triggers heavy dictionary lookups, disable
      spellcheck: false,
      // PERFORMANCE: WebGL for GPU-accelerated rendering
      webgl: true,
      // PERFORMANCE: V8 compiles JS to bytecode eagerly, eliminating re-parse costs
      v8CacheOptions: 'code',
      // PERFORMANCE: Enable preferred size mode for efficient layout
      enablePreferredSizeMode: true,
      // PERFORMANCE: Smooth font rendering
      defaultFontFamily: { standard: 'system-ui' }
    },
    icon: getAppIcon(),
    show: false,
    backgroundColor: '#09090b',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'win32' ? {
      color: '#00000000',
      symbolColor: '#71717a',
      height: 36
    } : {
      color: '#ffffff',
      symbolColor: '#71717a',
      height: 44
    },
    trafficLightPosition: { x: 18, y: 15 },
    hasShadow: true,
    resizable: true,
    movable: true,
    maximizable: true,
    fullscreenable: true,
    roundedCorners: true,
    thickFrame: process.platform === 'win32'
  });
  performanceFor(mainWindow.webContents);

  // Show window when ready to prevent white flash
  mainWindow.once('ready-to-show', function () {
    mainWindow.show();
    logger.log('info', 'Main', 'Window ready-to-show triggered');
  });

  // ── Seamless Title Bar: inject CSS/JS after page loads ──────────────
  mainWindow.webContents.on('did-finish-load', function () {
    injectTitleBarAdaptations();
  });

  // Block DevTools shortcuts in production
  if (app.isPackaged) {
    mainWindow.webContents.on('before-input-event', function (event, input) {
      // Block F12, Ctrl+Shift+I, Ctrl+Shift+J, Cmd+Option+I, Cmd+Option+J
      if (input.key === 'F12') { event.preventDefault(); return; }
      if ((input.control || input.meta) && input.shift && (input.key === 'I' || input.key === 'i' || input.key === 'J' || input.key === 'j')) { event.preventDefault(); return; }
      if (input.meta && input.alt && (input.key === 'I' || input.key === 'i')) { event.preventDefault(); return; }
    });
  }

  // Clear macOS dock badge when window receives focus
  mainWindow.on('focus', function () {
    if (process.platform === 'darwin') {
      app.setBadgeCount(0);
    }
  });

  // Log renderer console errors for debugging (skip warnings to reduce overhead)
  mainWindow.webContents.on('console-message', function (detailsOrEvent, legacyLevel, legacyMessage) {
    var isModernEvent = detailsOrEvent && typeof detailsOrEvent.level === 'string';
    var level = isModernEvent ? detailsOrEvent.level : legacyLevel;
    var message = isModernEvent ? detailsOrEvent.message : legacyMessage;

    if (level === 'error' || level >= 3) {
      logger.log('error', 'Renderer', message || 'Unknown renderer error');
    }
  });

  mainWindow.webContents.on('preload-error', function (event, preloadPath, error) {
    logger.log('error', 'Renderer', 'Preload failed: ' + (error?.message || error || preloadPath));
  });

  // Handle render process crashes - recreate window to avoid loading into dead renderer
  mainWindow.webContents.on('render-process-gone', function (event, details) {
    if (isQuitting || isMaintenanceShutdownActive()) return;
    const crashedWindow = mainWindow;
    const now = Date.now();
    logger.log('error', 'Main', 'Render process gone: ' + details.reason + ' (exitCode: ' + details.exitCode + ')');

    // If an update download was in progress in main process, mark it as failed
    // so it can be retried after window recreation
    var wasDownloading = isDownloadingUpdate;
    if (isDownloadingUpdate) {
      logger.log('warn', 'Main', 'Renderer crashed during update download — will retry after recovery');
      isDownloadingUpdate = false;
    }

    // Cancel any pending load
    clearTimeout(loaderTimer);
    clearTimeout(loadTimeout);
    clearTimeout(navigationSafetyTimer);
    isLoadingApp = false;
    isNavigating = false;

    // Reset crash count if more than 30 seconds since last crash
    if (now - lastCrashTime > 30000) {
      crashCount = 0;
    }
    lastCrashTime = now;
    crashCount++;

    if (crashCount <= MAX_CRASH_RECOVERY) {
      logger.log('warn', 'Main', 'Crash recovery (' + crashCount + '/' + MAX_CRASH_RECOVERY + ') - recreating window');
      // Destroy the broken window and recreate from scratch
      setTimeout(function () {
        if (isQuitting || mainWindow !== crashedWindow) return;
        try {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.destroy();
          }
        } catch (e) { /* already destroyed */ }
        mainWindow = null;
        if (crashCount <= 2) {
          recoverMainWindow();
          return;
        }
        createWindow();
        // After window is created, show offline page instead of loading the app
        // (which might crash again immediately)
        setTimeout(function () {
          if (mainWindow && !mainWindow.isDestroyed()) {
            showOfflinePage('crash', null, 'Renderer crashed: ' + details.reason);
          }
        }, 500);
      }, crashCount === 1 ? 0 : 1000);
    } else {
      logger.log('error', 'Main', 'Max crash recovery attempts reached');
      // Try one last time with a fresh window
      try {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
      } catch (e) { /* ignore */ }
      mainWindow = null;
      createWindow();
      showCrashPage();
    }
  });

  // Handle unresponsive page
  mainWindow.webContents.on('unresponsive', function () {
    logger.log('warn', 'Main', 'Page became unresponsive');
  });

  mainWindow.webContents.on('responsive', function () {
    logger.log('info', 'Main', 'Page became responsive');
  });

  // Setup window events
  setupWindowEvents();

  // Setup IPC handlers
  setupIPCHandlers();

  // Show welcome screen on first launch, otherwise show loader
  var hasSeenWelcome = store.get('hasSeenWelcome', false);
  if (!hasSeenWelcome) {
    showWelcomeScreen();
  } else {
    showLoader();
  }

  logger.log('info', 'Main', 'Window created');
}

/**
 * Inject CSS and JS into the loaded page for seamless title bar integration.
 * - Makes the header draggable (window move).
 * - Adds platform-specific padding so traffic lights (macOS) or 
 *   window controls (Windows) don't overlap interactive elements.
 * - Detects theme/dark mode changes and updates the title bar overlay color.
 */
function injectTitleBarAdaptations() {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  var platformCSS = '';
  if (process.platform === 'darwin') {
    // macOS: push sidebar content below traffic lights
    platformCSS = '\n' +
      'aside[style*="--color-bg-sidebar"] { padding-top: 38px !important; }\n' +
      'aside.fixed.inset-y-0 { padding-top: 38px !important; }\n';
  } else {
    // Windows / Linux: push header right side left of window controls
    platformCSS = '\n' +
      'header.talio-navigation-header { padding-right: 140px !important; }\n';
  }

  var css =
    '/* Electron: Seamless title bar */\n' +
    'body { -webkit-app-region: no-drag; }\n' +
    'header.talio-navigation-header { position: relative !important; -webkit-app-region: drag; }\n' +
    ':is(button, a, input, textarea, select, label, summary, [role="button"], [tabindex], [contenteditable="true"], .cursor-pointer),\n' +
    ':is(button, a, label, summary, [role="button"], [tabindex], [contenteditable="true"], .cursor-pointer) *,\n' +
    '[role="dialog"], [role="dialog"] *, [role="alertdialog"], [role="alertdialog"] * { -webkit-app-region: no-drag !important; }\n' +
    platformCSS;

  mainWindow.webContents.insertCSS(css).catch(function () { });

  // Inject theme color detection - watches for dark mode / theme changes and syncs title bar
  // Uses a guard flag to prevent accumulating observers/intervals across navigations
  var themeScript =
    '(function() {\n' +
    '  if (window.__TALIO_TITLEBAR_INJECTED__) return;\n' +
    '  window.__TALIO_TITLEBAR_INJECTED__ = true;\n' +
    '  var _lastColor = "";\n' +
    '  function syncTitleBar() {\n' +
    '    var header = document.querySelector("header.talio-navigation-header");\n' +
    '    var bgColor = "#ffffff";\n' +
    '    if (header) {\n' +
    '      bgColor = getComputedStyle(header).backgroundColor;\n' +
    '    } else {\n' +
    '      bgColor = getComputedStyle(document.body).backgroundColor || "#ffffff";\n' +
    '    }\n' +
    '    if (bgColor !== _lastColor) {\n' +
    '      _lastColor = bgColor;\n' +
    '      if (window.electronAPI && window.electronAPI.setTitleBarColor) {\n' +
    '        window.electronAPI.setTitleBarColor(bgColor);\n' +
    '      }\n' +
    '    }\n' +
    '  }\n' +
    '  var _debounce = null;\n' +
    '  var obs = new MutationObserver(function() {\n' +
    '    clearTimeout(_debounce);\n' +
    '    _debounce = setTimeout(syncTitleBar, 300);\n' +
    '  });\n' +
    '  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });\n' +
    '  setTimeout(syncTitleBar, 800);\n' +
    '})()';

  mainWindow.webContents.executeJavaScript(themeScript).catch(function () { });
}

/**
 * Show welcome/onboarding screen on first launch
 */
function showWelcomeScreen() {
  clearLaunchWhitescreenChecks();

  var welcomePath = path.join(__dirname, 'welcome.html');
  mainWindow.loadFile(welcomePath);

  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }

  logger.log('info', 'Main', 'Showing welcome screen (first launch)');
}

/**
 * Show loading screen while app loads
 */
function showLoader() {
  clearLaunchWhitescreenChecks();

  var loaderPath = path.join(__dirname, 'loader.html');
  mainWindow.loadFile(loaderPath).catch(function (error) {
    logger.log('warn', 'Main', 'Failed to load loader page: ' + error.message);
  });

  // Show window immediately for loader (bypass ready-to-show for data URL)
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }

  // Don't auto-call loadApp() — the startup sequence (app.whenReady) or the
  // caller (welcome-complete IPC) will trigger loadApp() after safety checks.
}

/**
 * Load the main application
 */
function loadApp(options) {
  options = options || {};

  if (!mainWindow || mainWindow.isDestroyed()) {
    logger.log('warn', 'Main', 'loadApp skipped - window not available');
    isLoadingApp = false;
    return;
  }
  // If the renderer has crashed, recreate the window first
  if (mainWindow.webContents.isCrashed()) {
    logger.log('warn', 'Main', 'loadApp skipped - renderer is crashed, recreating window');
    isLoadingApp = false;
    scheduleWindowRecreation();
    return;
  }
  if (isLoadingApp || isNavigating) {
    logger.log('info', 'Main', 'loadApp debounced - already ' + (isLoadingApp ? 'loading' : 'navigating'));
    return;
  }
  if (isDownloadingUpdate) {
    logger.log('info', 'Main', 'loadApp skipped — update download in progress');
    return;
  }
  isLoadingApp = true;
  isNavigating = true;
  clearLaunchWhitescreenChecks();
  clearTimeout(navigationSafetyTimer);
  navigationSafetyTimer = setTimeout(function () { isNavigating = false; }, 20000);
  loadRetries++;
  var targetUrl = resolveAppNavigationUrl(APP_ORIGIN, APP_URL, options.url);
  logger.log('info', 'Main', 'Loading app URL (attempt ' + loadRetries + '/' + MAX_LOAD_RETRIES + ')' + (options.forceFresh ? ' [fresh]' : '') + ': ' + targetUrl);

  // Set timeout for loading
  clearTimeout(loadTimeout);
  loadTimeout = setTimeout(function () {
    handleLoadTimeout();
  }, LOADER_TIMEOUT_MS);

  try {
    var loadOptions = options.forceFresh ? {
      extraHeaders: 'Cache-Control: no-cache, no-store, must-revalidate\nPragma: no-cache\nExpires: 0\n'
    } : undefined;

    var loadPromise = loadOptions
      ? mainWindow.loadURL(targetUrl, loadOptions)
      : mainWindow.loadURL(targetUrl);

    loadPromise.then(function () {
      clearTimeout(loadTimeout);
      clearTimeout(navigationSafetyTimer);
      loadRetries = 0;
      isLoadingApp = false;
      isNavigating = false;
      scheduleLaunchWhitescreenChecks();
      logger.log('info', 'Main', 'App loaded successfully');
    }).catch(function (error) {
      isLoadingApp = false;
      isNavigating = false;
      clearLaunchWhitescreenChecks();
      clearTimeout(navigationSafetyTimer);
      // Ignore intentionally aborted navigations (e.g. offline page took over)
      if (error.message && error.message.includes('ERR_ABORTED')) {
        logger.log('info', 'Main', 'Load aborted (intentional) — skipping error handler');
        clearTimeout(loadTimeout);
        return;
      }
      logger.log('error', 'Main', 'Load failed: ' + error.message);
      handleLoadError(error);
    });
  } catch (e) {
    isLoadingApp = false;
    isNavigating = false;
    clearLaunchWhitescreenChecks();
    clearTimeout(navigationSafetyTimer);
    logger.log('error', 'Main', 'loadApp exception: ' + e.message);
    showOfflinePage('offline', null, e.message);
  }
}

/**
 * Handle load timeout
 */
function handleLoadTimeout() {
  isLoadingApp = false;
  isNavigating = false;
  clearLaunchWhitescreenChecks();
  clearTimeout(navigationSafetyTimer);
  logger.log('warn', 'Main', 'Load timeout reached');
  showOfflinePage('timeout', null, 'Connection timed out');
}

/**
 * Handle load error
 */
function handleLoadError(error) {
  clearTimeout(loadTimeout);
  clearTimeout(navigationSafetyTimer);
  clearLaunchWhitescreenChecks();
  isLoadingApp = false;
  isNavigating = false;
  logger.log('error', 'Main', 'Load error: ' + error.message);

  // Determine error type from error message/code
  var errorType = 'offline';
  var errorCode = null;
  var errorDesc = error.message;

  if (error.message.includes('ERR_INTERNET_DISCONNECTED') ||
    error.message.includes('ERR_NETWORK_CHANGED') ||
    error.message.includes('net::ERR_NETWORK_IO_SUSPENDED')) {
    errorType = 'offline';
  } else if (error.message.includes('ERR_NAME_NOT_RESOLVED') ||
    error.message.includes('ERR_NAME_RESOLUTION_FAILED')) {
    errorType = 'dns';
  } else if (error.message.includes('ERR_CONNECTION_TIMED_OUT') ||
    error.message.includes('ERR_TIMED_OUT')) {
    errorType = 'timeout';
  } else if (error.message.includes('ERR_SSL') ||
    error.message.includes('ERR_CERT')) {
    errorType = 'ssl';
  } else if (error.message.includes('ERR_CONNECTION_REFUSED') ||
    error.message.includes('ERR_CONNECTION_RESET') ||
    error.message.includes('ERR_CONNECTION_CLOSED')) {
    errorType = 'server-error';
  }

  showOfflinePage(errorType, errorCode, errorDesc);
}

/**
 * Show offline/error page
 */
function showOfflinePage(errorType, errorCode, errorDesc) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (isDownloadingUpdate) {
    logger.log('info', 'Main', 'showOfflinePage skipped — update download in progress');
    return;
  }

  // Stop any in-progress navigation to prevent concurrent loads
  try { mainWindow.webContents.stop(); } catch (e) { /* ignore */ }

  isLoadingApp = false;
  isNavigating = false;
  clearTimeout(navigationSafetyTimer);
  clearTimeout(loadTimeout);
  clearTimeout(loaderTimer);
  clearTimeout(pendingReloadTimeout);
  clearLaunchWhitescreenChecks();

  // If the renderer process is dead, we can't load into it — recreate first
  if (mainWindow.webContents.isCrashed()) {
    logger.log('warn', 'Main', 'showOfflinePage: renderer is crashed, recreating window first');
    try { mainWindow.destroy(); } catch (e) { /* ignore */ }
    mainWindow = null;
    createWindow();
    // After fresh window, try loading offline page
    setTimeout(function () {
      if (mainWindow && !mainWindow.isDestroyed()) {
        var offlinePath = path.join(__dirname, 'offline.html');
        var query = { appUrl: APP_URL };
        if (errorType) query.type = errorType;
        if (errorCode) query.code = String(errorCode);
        if (errorDesc) query.desc = encodeURIComponent(errorDesc);
        mainWindow.loadFile(offlinePath, { query: query }).catch(function () { });
      }
    }, 500);
    return;
  }

  var offlinePath = path.join(__dirname, 'offline.html');
  var query = { appUrl: APP_URL };
  if (errorType) query.type = errorType;
  if (errorCode) query.code = String(errorCode);
  if (errorDesc) query.desc = encodeURIComponent(errorDesc);

  logger.log('info', 'Main', 'Showing offline page: type=' + errorType + ', code=' + errorCode);

  // Use loadFile instead of loadURL for local files — more reliable and avoids file:// protocol issues
  mainWindow.loadFile(offlinePath, { query: query }).catch(function (e) {
    logger.log('error', 'Main', 'Failed to load offline page: ' + e.message);
  });

  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
}

/**
 * Show crash page when renderer keeps crashing
 */
function showCrashPage() {
  // Use the offline page with crash error type for consistent UI
  showOfflinePage('crash', null, 'The app encountered a rendering error');
  logger.log('info', 'Main', 'Showing crash page via offline handler');
}

// A window close is not a request to end the desktop session. Do not
// display a Quit choice or change attendance from either close control.
function closeToTray() {
  if (!mainWindow || mainWindow.isDestroyed() || isQuitting || isMaintenanceShutdownActive()) return;
  if (tray && !tray.isDestroyed()) mainWindow.hide();
  else mainWindow.minimize();
}

function setupWindowEvents() {
  mainWindow.on('session-end', handleSystemShutdown);
  mainWindow.on('close', function (event) {
    if (isMaintenanceShutdownActive() || isQuitting) return;
    event.preventDefault();
    closeToTray();
  });

  mainWindow.on('closed', function () {
    if (windowRecreateTimer) {
      clearTimeout(windowRecreateTimer);
      windowRecreateTimer = null;
    }

    if (isMaintenanceShutdownActive() || isQuitting) {
      logger.log('info', 'Main', 'Window closed during shutdown - recreation suppressed');
      mainWindow = null;
      return;
    }

    logger.log('warn', 'Main', 'Window was closed/destroyed - scheduling recreation');
    mainWindow = null;
    // Auto-recreate window if it was destroyed
    scheduleWindowRecreation();
  });

  mainWindow.on('resize', saveWindowBounds);
  mainWindow.on('move', saveWindowBounds);

  // Handle navigation - did-finish-load fires for successful loads
  mainWindow.webContents.on('did-finish-load', function () {
    const url = mainWindow.webContents.getURL();
    logger.log('info', 'Main', 'Page loaded: ' + url);

    // Only inject auth listener for actual app pages, not data URLs
    if (url.startsWith(APP_URL)) {
      injectAuthListener();
      scheduleLaunchWhitescreenChecks();
    } else {
      clearLaunchWhitescreenChecks();
    }
  });

  // Handle page load failures - show offline page for network/server errors
  mainWindow.webContents.on('did-fail-load', function (event, errorCode, errorDescription, validatedURL, isMainFrame) {
    if (isMainFrame) {
      // If another navigation or loadApp is handling this, skip to avoid double-navigation
      if (isLoadingApp || isNavigating) {
        logger.log('info', 'Main', 'did-fail-load while ' + (isLoadingApp ? 'loadApp' : 'navigation') + ' active — skipping');
        return;
      }
      if (isDownloadingUpdate) {
        logger.log('info', 'Main', 'did-fail-load skipped — update download in progress');
        return;
      }
      logger.log('error', 'Main', 'Page failed to load: ' + errorDescription + ' (' + errorCode + ') - ' + validatedURL);

      // Map error codes to error types
      var errorType = 'offline';
      var httpCode = null;

      // Network errors
      if (errorCode === -106) { // ERR_INTERNET_DISCONNECTED
        errorType = 'offline';
      } else if (errorCode === -105 || errorCode === -137) { // ERR_NAME_NOT_RESOLVED, ERR_NAME_RESOLUTION_FAILED
        errorType = 'dns';
      } else if (errorCode === -102 || errorCode === -118) { // ERR_CONNECTION_REFUSED, ERR_CONNECTION_TIMED_OUT
        errorType = 'server-error';
      } else if (errorCode === -7) { // ERR_TIMED_OUT
        errorType = 'timeout';
      } else if (errorCode === -200 || errorCode === -201 || errorCode === -202) { // SSL errors
        errorType = 'ssl';
      } else if (errorCode === -21) { // ERR_NETWORK_CHANGED
        // Network interface changed — treat as offline; auto-retry will reconnect
        errorType = 'offline';
      } else if (errorCode === -100 || errorCode === -101) { // ERR_CONNECTION_CLOSED, ERR_CONNECTION_RESET
        errorType = 'server-error';
      } else if (errorCode === -3) { // ERR_ABORTED - usually navigation was cancelled
        // Don't show offline page for aborted requests (e.g., navigation change)
        return;
      } else if (errorCode === -6) { // ERR_FILE_NOT_FOUND
        logger.log('warn', 'Main', 'File not found during main-frame load, attempting whitescreen recovery...');
        recoverFromWhitescreen('missing-resource').catch(function (recoveryError) {
          logger.log('error', 'Main', 'Whitescreen recovery failed: ' + recoveryError.message);
        });
        return;
      }

      showOfflinePage(errorType, httpCode, errorDescription);
    }
  });

  // Handle HTTP errors (4xx, 5xx) - intercept responses
  mainWindow.webContents.on('did-navigate', function (event, url, httpResponseCode) {
    if (httpResponseCode >= 500) {
      // Skip if loadApp() is already handling this navigation
      if (isLoadingApp || isNavigating) {
        logger.log('info', 'Main', 'did-navigate 500 while loadApp active — letting loadApp handle it');
        return;
      }
      logger.log('error', 'Main', 'HTTP error ' + httpResponseCode + ' for ' + url);
      showOfflinePage('server-error', httpResponseCode.toString(), 'HTTP ' + httpResponseCode);
    } else if (httpResponseCode >= 400 && httpResponseCode !== 401 && httpResponseCode !== 404) {
      logger.log('warn', 'Main', 'HTTP client error ' + httpResponseCode + ' for ' + url);
    }
  });

  // Also handle in-page HTTP errors via response interception
  mainWindow.webContents.session.webRequest.onCompleted(
    { urls: [APP_URL_PATTERN] },
    function (details) {
      // Check for server errors on main frame navigation
      if (details.resourceType === 'mainFrame' && details.statusCode >= 500) {
        // Skip if loadApp() is already handling this navigation
        if (isLoadingApp || isNavigating) {
          logger.log('info', 'Main', 'webRequest 500 while loadApp active — letting loadApp handle it');
          return;
        }
        logger.log('error', 'Main', 'Server error ' + details.statusCode + ' for ' + details.url);
        showOfflinePage('server-error', details.statusCode.toString(), 'Server returned ' + details.statusCode);
      }
    }
  );

  // Inject AudioContext disable as EARLY as possible — at navigation start,
  // before any page scripts execute. dom-ready is too late because React
  // hydration can trigger AudioContext before the patch lands.
  mainWindow.webContents.on('did-start-navigation', function (detailsOrEvent, legacyUrl, legacyIsInPlace, legacyIsMainFrame) {
    var isModernEvent = detailsOrEvent && typeof detailsOrEvent.url === 'string';
    var url = isModernEvent ? detailsOrEvent.url : legacyUrl;
    var isMainFrame = isModernEvent ? detailsOrEvent.isMainFrame : legacyIsMainFrame;

    if (isMainFrame && url.startsWith(APP_URL)) {
      injectAudioDisable();
    }
  });

  // Handle DOM ready - page is interactive
  mainWindow.webContents.on('dom-ready', function () {
    logger.log('info', 'Main', 'DOM ready');

    // Re-inject AudioContext disable at dom-ready as a safety net
    const url = mainWindow.webContents.getURL();
    if (url.startsWith(APP_URL)) {
      injectAudioDisable();
    }
  });

  // Handle new window requests (open in browser)
  mainWindow.webContents.setWindowOpenHandler(function (details) {
    const camera = cameraWindowOptions(details, mainWindow.webContents.getURL(), APP_ORIGIN);
    if (camera) {
      const area = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
      Object.assign(camera.overrideBrowserWindowOptions, { x: Math.round(area.x + (area.width - camera.overrideBrowserWindowOptions.width) / 2), y: area.y });
      return camera;
    }
    const pip = pipWindowOptions(details, mainWindow.webContents.getURL(), APP_ORIGIN);
    if (pip) {
      const features = Object.fromEntries(String(details.features || '').split(',').map(part => part.trim().split('=')));
      const width = Math.max(180, Math.min(1200, Number(features.width) || 400));
      const height = Math.max(80, Math.min(1200, Number(features.height) || 120));
      const saved = savedPipPoint(store.get('miraPipPositionV1'), { width, height });
      const display = saved ? screen.getDisplayNearestPoint({ x: Math.round(saved.x + width / 2), y: Math.round(saved.y + height / 2) }) : screen.getDisplayMatching(mainWindow.getBounds());
      Object.assign(pip.overrideBrowserWindowOptions, pipBounds(display.workArea, { width, height }, 16, saved));
      return pip;
    }
    if (/^https?:\/\//i.test(details.url)) shell.openExternal(details.url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('did-create-window', function (child, details) {
    if (details.frameName === 'talio-camera-notch') {
      const parent = mainWindow;
      let cameraPositionRevision = 0;
      let cameraAspectRatio = 16 / 9;
      const positionCamera = async (reveal = false) => {
        if (child.isDestroyed() || parent.isDestroyed()) return;
        const revision = ++cameraPositionRevision;
        const { inset, ...bounds } = await cameraNotchGeometry(screen.getDisplayMatching(parent.getBounds()), cameraAspectRatio);
        if (child.isDestroyed() || parent.isDestroyed() || revision !== cameraPositionRevision) return;
        child.setBounds(bounds);
        await child.webContents.executeJavaScript(`document.documentElement.style.setProperty('--mira-camera-inset', '${inset}px')`).catch(() => {});
        if (reveal === true && !child.isDestroyed()) {
          child.showInactive();
          await child.webContents.executeJavaScript("document.documentElement.style.setProperty('--mira-camera-animation-state', 'running')").catch(() => {});
        }
      };
      child.setParentWindow(null); child.setAlwaysOnTop(true, process.platform === 'darwin' ? 'pop-up-menu' : 'floating');
      const resizeCamera = (event, layout) => {
        if (event.sender !== parent.webContents || event.senderFrame !== parent.webContents.mainFrame) return;
        try { if (new URL(event.senderFrame.url).origin !== APP_ORIGIN) return; } catch { return; }
        if (!Number.isFinite(layout?.aspectRatio) || layout.aspectRatio < .25 || layout.aspectRatio > 4) return;
        cameraAspectRatio = layout.aspectRatio;
        // about:blank can paint before did-create-window attaches ready-to-show.
        // The opener sends layout after React commits the portal; this is the
        // reliable content-ready signal, not a timer or a missed native event.
        void positionCamera(true);
      };
      ipcMain.on('mira-camera-layout', resizeCamera);
      if (process.platform === 'darwin') child.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      child.once('ready-to-show', () => { void positionCamera(true); });
      parent.on('move', positionCamera); screen.on('display-metrics-changed', positionCamera); screen.on('display-removed', positionCamera);
      const stopCamera = () => { if (!child.isDestroyed()) child.close(); };
      powerMonitor.on('lock-screen', stopCamera); powerMonitor.on('suspend', stopCamera);
      child.once('closed', () => { ipcMain.removeListener('mira-camera-layout', resizeCamera); parent.removeListener('move', positionCamera); screen.removeListener('display-metrics-changed', positionCamera); screen.removeListener('display-removed', positionCamera); powerMonitor.removeListener('lock-screen', stopCamera); powerMonitor.removeListener('suspend', stopCamera); });
      child.webContents.on('will-navigate', event => event.preventDefault());
      child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      return;
    }
    if (details.frameName !== 'talio-live-pip') return;
    // A reload can replace the renderer while its detached transparent child
    // is still on screen. Only the newest shared Mira/meeting window owns PiP.
    const previous = livePipWindow;
    livePipWindow = child;
    if (previous && previous !== child && !previous.isDestroyed()) previous.destroy();
    // The live MIRA PiP is an independent desktop surface. Disowning it keeps
    // closing that child from activating/revealing the main Talio window.
    child.setParentWindow(null);
    child.setAlwaysOnTop(true, 'screen-saver');
    // Restore only an intentional drag, clamped to currently connected displays.
    child.miraUserPosition = savedPipPoint(store.get('miraPipPositionV1'), child.getBounds()) || null;
    let positioning = false;
    let applyingBounds = false;
    const positionPip = () => {
      if (positioning || livePipWindow !== child || child.isDestroyed() || !mainWindow || mainWindow.isDestroyed()) return;
      positioning = true;
      try {
        const savedPipPosition = child.miraUserPosition;
        const display = savedPipPosition && Number.isFinite(savedPipPosition.x) && Number.isFinite(savedPipPosition.y)
          ? screen.getDisplayNearestPoint({ x: Math.round(savedPipPosition.x + child.getBounds().width / 2), y: Math.round(savedPipPosition.y + child.getBounds().height / 2) })
          : screen.getDisplayMatching(mainWindow.getBounds());
        const bounds = pipBounds(display.workArea, child.getBounds(), 16, savedPipPosition, child.miraFaceInsets);
        const current = child.getBounds();
        if (Object.keys(bounds).some(key => bounds[key] !== current[key])) {
          applyingBounds = true;
          child.setBounds(bounds);
          // Electron emits `moved` asynchronously on some platforms. Keep the
          // restored/clamped bounds from overwriting the user's saved position.
          setImmediate(() => { applyingBounds = false; });
        }
      } finally { positioning = false; }
    };
    positionPip();
    let savePositionTimer;
    const rememberDrag = point => {
      child.miraUserPosition = point;
      clearTimeout(savePositionTimer);
      savePositionTimer = setTimeout(() => {
        if (!child.isDestroyed()) store.set('miraPipPositionV1', { ...child.getBounds(), ...child.miraUserPosition });
      }, 200);
    };
    child.on('mira-user-moved', rememberDrag);
    let hideAppAfterPipClose = false;
    child.on('close', () => {
      clearTimeout(savePositionTimer);
      if (child.miraUserPosition) store.set('miraPipPositionV1', { ...child.getBounds(), ...child.miraUserPosition });
      // On macOS, closing the last visible child can activate the owning app.
      // If Talio's main window was not focused before close, return to the app
      // the user was using instead of surfacing the dashboard.
      hideAppAfterPipClose = process.platform === 'darwin' && !mainWindow.isFocused();
    });
    child.on('resize', positionPip);
    // Window managers may apply an initial position after did-create-window.
    // Re-anchor at visibility and after unsolicited moves as well as resizing.
    child.on('show', positionPip);
    child.on('move', positionPip);
    child.on('moved', positionPip);
    mainWindow.on('move', positionPip);
    screen.on('display-metrics-changed', positionPip);
    screen.on('display-removed', positionPip);
    const parent = mainWindow;
    const opener = parent.webContents;
    const retirePip = () => {
      if (livePipWindow !== child) return;
      livePipWindow = null;
      if (!child.isDestroyed()) child.destroy();
    };
    // Client-side route changes keep the same document and live portal.
    opener.once('did-navigate', retirePip);
    opener.once('render-process-gone', retirePip);
    parent.once('closed', retirePip);
    child.once('closed', () => {
      clearTimeout(savePositionTimer);
      opener.removeListener('did-navigate', retirePip);
      opener.removeListener('render-process-gone', retirePip);
      parent.removeListener('closed', retirePip);
      parent.removeListener('move', positionPip);
      screen.removeListener('display-metrics-changed', positionPip);
      screen.removeListener('display-removed', positionPip);
      if (livePipWindow !== child) return;
      livePipWindow = null;
      if (hideAppAfterPipClose) setImmediate(() => { if (!livePipWindow) app.hide(); });
    });
    // Do not steal focus from the application the user just switched to.
    child.once('ready-to-show', () => { if (livePipWindow === child && !child.isDestroyed()) { positionPip(); child.showInactive(); positionPip(); } });
    // Keep the main app visible while making PiP available across Spaces.
    if (process.platform === 'darwin') child.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    child.webContents.on('will-navigate', event => event.preventDefault());
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });

  // Handle certificate errors gracefully
  mainWindow.webContents.on('certificate-error', function (event, url, error, cert, callback) {
    logger.log('warn', 'Main', 'Certificate error: ' + error);
    callback(false);
  });
}

// createWindow only displays the loader. Repeat the version gate before
// navigating, and ignore a stale response if the window was replaced again.
function recoverMainWindow() {
  clearTimeout(loadTimeout);
  clearTimeout(navigationSafetyTimer);
  isLoadingApp = false;
  isNavigating = false;
  createWindow();
  setupNetworkMonitoring();
  restoreSavedAuthentication();
  if (!store.get('hasSeenWelcome', false) || isDownloadingUpdate) return;
  const target = mainWindow;
  checkForceUpdate().then(required => {
    if (!required && !isQuitting && target === mainWindow && !target.isDestroyed()) loadApp();
  });
}

function scheduleWindowRecreation() {
  if (isMaintenanceShutdownActive() || isQuitting) {
    logger.log('info', 'Main', 'Skipping window recreation during shutdown');
    return;
  }

  // 'closed' and 'window-all-closed' can fire together. Recover once, after
  // Electron has finished destroying the window, not on a polling interval.
  if (windowRecreateTimer) return;
  windowRecreateTimer = setTimeout(function () {
    windowRecreateTimer = null;
    if (!isQuitting && !isMaintenanceShutdownActive() && (!mainWindow || mainWindow.isDestroyed())) {
      logger.log('info', 'Main', 'Watchdog: Recreating destroyed window');
      recoverMainWindow();
      showNotification('Talio restarted', 'The desktop window was reopened after an unexpected exit.');
    }
  }, 0);
}

/**
 * Save window bounds for next launch
 */
function saveWindowBounds() {
  if (mainWindow) {
    const bounds = mainWindow.getBounds();
    store.set('windowBounds', bounds);
  }
}

/**
 * Inject AudioContext disable to prevent renderer crashes
 * MUST be called at dom-ready, before React hydration
 */
function injectAudioDisable() {
  // Native Web Audio is required by MIRA's worklet capture and streaming TTS.
  // Retain the old compatibility shim only as an explicit diagnostic fallback.
  if (process.env.TALIO_LEGACY_AUDIO_FALLBACK !== 'true') return;
  const disableAudioScript = '(' + (function () {
    // CRITICAL: Disable AudioContext to prevent renderer crashes in Electron
    // This must run before any audio initialization
    if (window.__TALIO_AUDIO_DISABLED__) return;
    window.__TALIO_AUDIO_DISABLED__ = true;

    try {
      var OriginalAudioContext = window.AudioContext || window.webkitAudioContext;

      window.AudioContext = function () {
        console.log('[Talio Desktop] AudioContext disabled for stability');
        return {
          state: 'suspended',
          sampleRate: 44100,
          destination: { channelCount: 2 },
          resume: function () { return Promise.resolve(); },
          suspend: function () { return Promise.resolve(); },
          close: function () { return Promise.resolve(); },
          createGain: function () {
            var audioParam = {
              value: 0,
              setValueAtTime: function () { return this; },
              linearRampToValueAtTime: function () { return this; },
              exponentialRampToValueAtTime: function () { return this; },
              setTargetAtTime: function () { return this; },
              setValueCurveAtTime: function () { return this; },
              cancelScheduledValues: function () { return this; }
            };
            return {
              connect: function () { return this; },
              disconnect: function () { },
              gain: audioParam
            };
          },
          createBufferSource: function () {
            return {
              connect: function () { return this; },
              disconnect: function () { },
              start: function () { },
              stop: function () { },
              buffer: null
            };
          },
          createOscillator: function () {
            var audioParam = {
              value: 440,
              setValueAtTime: function () { return this; },
              linearRampToValueAtTime: function () { return this; },
              exponentialRampToValueAtTime: function () { return this; },
              setTargetAtTime: function () { return this; },
              setValueCurveAtTime: function () { return this; },
              cancelScheduledValues: function () { return this; }
            };
            return {
              connect: function () { return this; },
              disconnect: function () { },
              start: function () { },
              stop: function () { },
              type: 'sine',
              frequency: audioParam,
              detune: audioParam
            };
          },
          decodeAudioData: function (buffer, success, error) {
            if (error) error(new Error('AudioContext disabled in desktop app'));
            return Promise.reject(new Error('AudioContext disabled in desktop app'));
          }
        };
      };
      window.webkitAudioContext = window.AudioContext;
      console.log('[Talio Desktop] AudioContext patched for stability');
    } catch (e) {
      console.warn('[Talio Desktop] Failed to patch AudioContext:', e);
    }
  }).toString() + ')()';

  mainWindow.webContents.executeJavaScript(disableAudioScript).catch(function (e) {
    logger.log('warn', 'Main', 'Failed to inject audio disable script: ' + e.message);
  });
}

/**
 * Inject authentication listener into the page
 */
function injectAuthListener() {
  const script = '(' + (function () {
    if (window.__TALIO_AUTH_LISTENER_INJECTED__) return;
    window.__TALIO_AUTH_LISTENER_INJECTED__ = true;
    var lastAuthSignature = '';
    var signedOut = false;

    // Check for stored auth data
    function checkAuth() {
      try {
        var token = localStorage.getItem('token');
        if (!token && !signedOut && (lastAuthSignature || window.location.pathname === '/login')) {
          lastAuthSignature = '';
          signedOut = true;
          window.electronAPI.logout().catch(() => { signedOut = false; });
          return false;
        }
        var userStr = localStorage.getItem('user');
        if (token && userStr) {
          var user = JSON.parse(userStr);
          var signature = token + ':' + (user.userId || user._id || user.id || '');
          if (signature === lastAuthSignature) return true;
          lastAuthSignature = signature;
          signedOut = false;
          window.electronAPI.sendAuthData({ token: token, user: user }).catch(() => { lastAuthSignature = ''; });
          return true;
        }
      } catch (e) {
        console.error('[Talio Desktop] Auth check error:', e);
      }
      return false;
    }

    // The storage event only fires in *other* documents. Talio also signs
    // in/out via client navigation without ever reloading the main frame.
    checkAuth();
    window.addEventListener('storage', checkAuth);
    setInterval(checkAuth, 5000);
  }).toString() + ')()';

  mainWindow.webContents.executeJavaScript(script).catch(function () { });

  // Also inject network status listener
  injectNetworkStatusListener();
}

/**
 * Inject network status listener to detect when connection drops while app is running
 */
function injectNetworkStatusListener() {
  const networkScript = '(' + (function () {
    // Skip if already injected
    if (window.__TALIO_NETWORK_LISTENER_INJECTED__) return;
    window.__TALIO_NETWORK_LISTENER_INJECTED__ = true;

    // Listen for offline event
    window.addEventListener('offline', function () {
      if (window.electronAPI && window.electronAPI.setOnlineStatus) {
        window.electronAPI.setOnlineStatus(false);
      }
    });

    // Listen for online event  
    window.addEventListener('online', function () {
      if (window.electronAPI && window.electronAPI.setOnlineStatus) {
        window.electronAPI.setOnlineStatus(true);
      }
    });

    // Report initial state
    if (window.electronAPI && window.electronAPI.setOnlineStatus) {
      window.electronAPI.setOnlineStatus(navigator.onLine);
    }
  }).toString() + ')()';

  mainWindow.webContents.executeJavaScript(networkScript).catch(function (e) {
    logger.log('warn', 'Main', 'Failed to inject network listener: ' + e.message);
  });
}

/**
 * Setup IPC handlers
 */
function setupIPCHandlers() {
  if (ipcHandlersRegistered) {
    return;
  }

  ipcHandlersRegistered = true;

  ipcMain.handle('mira-app-snapshot', event => captureMiraAppSnapshot(event, mainWindow, APP_ORIGIN));
  ipcMain.handle('mira-desktop-screen', event => captureMiraDesktopScreen(event, mainWindow, APP_ORIGIN));

  ipcMain.handle('mira-wake', function (event) {
    return revealMiraWindow(event, mainWindow, APP_ORIGIN);
  });

  // App version
  ipcMain.handle('get-app-version', function () {
    return app.getVersion();
  });

  // App info (full details for App Info page)
  ipcMain.handle('get-app-info', function () {
    // Detect native architecture - on Apple Silicon running x64 under Rosetta, report arm64
    const nativeArch = (process.platform === 'darwin' && process.arch === 'x64' && app.runningUnderARM64Translation)
      ? 'arm64'
      : process.arch;

    return {
      version: app.getVersion(),
      platform: process.platform,
      arch: nativeArch,
      appPath: app.getAppPath(),
      userDataPath: app.getPath('userData'),
      isPackaged: app.isPackaged,
    };
  });

  // Authentication
  function fromTalio(event) {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents ||
        event.senderFrame !== event.sender.mainFrame) return false;
    try { return new URL(event.senderFrame.url).origin === APP_ORIGIN; } catch { return false; }
  }
  ipcMain.handle('auth-data', function (event, data) {
    if (!fromTalio(event)) return { success: false };
    handleAuthentication(data);
    return { success: true };
  });

  ipcMain.handle('logout', function (event) {
    if (!fromTalio(event)) return { success: false };
    handleLogout();
    return { success: true };
  });

  // Permission management
  const { createMiraComputer } = require('./miraComputer');
  const pointer = require('./miraPointer').createMiraPointer({ BrowserWindow, screen });
  const agentS = require('./miraAgentS').createAgentS({ packaged: app.isPackaged, resourcesPath: process.resourcesPath });
  let miraScreenLocked = false;
  const computer = createMiraComputer({ desktopCapturer, screen, store, pointer, systemPreferences, shell, globalShortcut, platform: process.platform, arch: process.arch, appVersion: app.getVersion(), electronVersion: process.versions.electron, resourcesPath: process.resourcesPath, packaged: app.isPackaged, agentS, revealMainWindow, ensurePermissions: () => miraPermissions.ensureDesktopAccess(), isLocked: () => miraScreenLocked });
  powerMonitor.on('lock-screen', () => { miraScreenLocked = true; void computer.stop(); });
  powerMonitor.on('unlock-screen', () => { miraScreenLocked = false; });
  powerMonitor.on('suspend', () => { void computer.stop(); });
  app.once('will-quit', () => { void computer.stop(); });
  ipcMain.handle('mira-computer', async (event, input) => {
    const result = await computer(event, mainWindow, APP_ORIGIN, input);
    if (trustedMiraSender(event, mainWindow, APP_ORIGIN)) {
      if (input?.operation === 'begin' && result.success) performanceFor(event.sender).set('desktop', true, 310000);
      if (input?.operation === 'cancel') performanceFor(event.sender).set('desktop', false);
    }
    return result;
  });
  const { trustedMiraSender, createMiraPermissions } = require('./miraPermissions');
  ipcMain.handle('mira-renderer-activity', (event, input) => {
    if (!trustedMiraSender(event, mainWindow, APP_ORIGIN) || !['voice', 'request'].includes(input?.source) || typeof input.active !== 'boolean') return false;
    performanceFor(event.sender).set(input.source, input.active, input.source === 'request' ? 310000 : 0);
    return true;
  });
  ipcMain.handle('mira-move-pip', (event, position) => {
    if (!trustedMiraSender(event, mainWindow, APP_ORIGIN) || !livePipWindow || livePipWindow.isDestroyed() || !Number.isFinite(position?.x) || !Number.isFinite(position?.y)) return { success: false };
    const point = { x: Math.round(Math.max(-100000, Math.min(100000, position.x))), y: Math.round(Math.max(-100000, Math.min(100000, position.y))) };
    let size = livePipWindow.getBounds();
    if (Number.isFinite(position.width) && Number.isFinite(position.height)) {
      size = { width: Math.round(Math.max(180, Math.min(1200, position.width))), height: Math.round(Math.max(80, Math.min(1200, position.height))) };
      livePipWindow.miraFaceInsets = Object.fromEntries(['top', 'right', 'bottom', 'left'].map(key => [key, Number.isFinite(position.insets?.[key]) ? Math.max(0, Math.min(40, position.insets[key])) : 0]));
    }
    if (position.layoutOnly === true) {
      // Renderer screenX/screenY can still be zero during startup. Resizing is
      // not a user drag and must not save that transient position.
      const previous = livePipWindow.getBounds();
      const moved = livePipWindow.miraUserPosition;
      const anchor = moved ? { x: moved.x + (previous.width - size.width) / 2, y: moved.y + previous.height - size.height } : undefined;
      const display = moved ? screen.getDisplayNearestPoint({ x: previous.x + previous.width / 2, y: previous.y + previous.height / 2 }) : screen.getDisplayMatching(mainWindow.getBounds());
      const bounds = pipBounds(display.workArea, size, 16, anchor, livePipWindow.miraFaceInsets);
      if (moved) livePipWindow.miraUserPosition = { x: bounds.x, y: bounds.y };
      livePipWindow.setBounds(bounds);
      return { success: true };
    }
    // Use the visible window centre, not transparent padding on a neighbouring display.
    const display = screen.getDisplayNearestPoint({ x: point.x + Math.round(size.width / 2), y: point.y + Math.round(size.height / 2) });
    livePipWindow.emit('mira-user-moved', point);
    livePipWindow.setBounds(pipBounds(display.workArea, size, 0, point, livePipWindow.miraFaceInsets));
    const { x, y } = livePipWindow.getBounds();
    livePipWindow.emit('mira-user-moved', { x, y });
    return { success: true };
  });
  const miraPermissions = createMiraPermissions({ systemPreferences, shell, store, dialog, desktopCapturer, platform: process.platform });
  ipcMain.handle('mira-permissions', (event, kind) => {
    if (!trustedMiraSender(event, mainWindow, APP_ORIGIN)) return { success: false };
    return kind ? miraPermissions.request(kind) : { success: true, permissions: miraPermissions.status() };
  });
  ipcMain.handle('check-screen-permission', function () {
    return {
      status: checkScreenRecordingPermission(),
      platform: process.platform
    };
  });

  ipcMain.handle('request-screen-permission', async function () {
    if (process.platform === 'darwin') {
      await promptScreenRecordingPermission(mainWindow);
      startScreenPermissionWatcher();
      return { prompted: true, status: checkScreenRecordingPermission() };
    }
    return { prompted: false, status: 'granted', platform: process.platform };
  });

  ipcMain.handle('get-all-permissions', function () {
    var permissions = {
      platform: process.platform,
      screenRecording: checkScreenRecordingPermission(),
      notifications: Notification.isSupported() ? 'granted' : 'unsupported'
    };

    if (process.platform === 'darwin') {
      permissions.camera = systemPreferences.getMediaAccessStatus('camera');
      permissions.microphone = systemPreferences.getMediaAccessStatus('microphone');
      permissions.accessibility = systemPreferences.isTrustedAccessibilityClient(false) ? 'granted' : 'denied';
    } else {
      permissions.camera = 'granted';
      permissions.microphone = 'granted';
      permissions.accessibility = 'granted';
    }

    return permissions;
  });

  // Screenshot service
  ipcMain.handle('start-capture', function () {
    return screenshotService.start();
  });

  ipcMain.handle('stop-capture', function () {
    screenshotService.stop();
    return { success: true };
  });

  // A realtime hint can request a fresh server check, never activate a window
  // directly or supply an account, shift or URL.
  ipcMain.handle('refresh-desktop-session', function (event) {
    if (fromTalio(event) && isAuthenticated && !isQuitting) void desktopSession.pulse();
  });

  // Attendance clock-in/out gating for screenshot capture
  ipcMain.handle('attendance-clock-in', function (event) {
    if (!isAuthenticated || !fromTalio(event)) return { success: false };
    desktopSession.pulse();
    logger.log('info', 'Main', 'IPC: attendance-clock-in received');
    screenshotService.setClockedIn(true);
    return { success: true, capturing: screenshotService.isCapturing };
  });

  ipcMain.handle('attendance-clock-out', function (event) {
    if (!isAuthenticated || !fromTalio(event)) return { success: false };
    desktopSession.pulse();
    logger.log('info', 'Main', 'IPC: attendance-clock-out received');
    screenshotService.setClockedIn(false);
    return { success: true, capturing: false };
  });

  ipcMain.handle('get-clock-in-status', function () {
    return { isClockedIn: screenshotService.getClockedIn(), isCapturing: screenshotService.isCapturing };
  });

  ipcMain.handle('manual-capture', async function () {
    return await screenshotService.manualCapture();
  });

  ipcMain.handle('get-capture-status', function () {
    return screenshotService.getStatus();
  });

  ipcMain.handle('get-capture-stats', function () {
    return screenshotService.getStats();
  });

  ipcMain.handle('get-session-info', function () {
    // Sessions removed in v6.x — kept as no-op for backward compatibility with renderer.
    return null;
  });

  // Network status - handle online/offline transitions
  ipcMain.handle('set-online-status', function (event, online) {
    screenshotService.setOnlineStatus(online);

    if (!mainWindow || mainWindow.isDestroyed()) return { success: true };

    var currentUrl = '';
    try { currentUrl = mainWindow.webContents.getURL(); } catch (e) { /* ignore */ }
    var isOnOfflinePage = currentUrl.includes('offline.html') || currentUrl.startsWith('file://');
    var isOnDataUrl = currentUrl.startsWith('data:');

    // If network went offline and we're on the app, show offline page
    if (!online && !isOnOfflinePage && !isOnDataUrl && !isNavigating) {
      logger.log('info', 'Main', 'Network went offline, showing offline page');
      showOfflinePage('offline', null, 'Network connection lost');
    }

    // If network came back online and we're on the offline page, reload the app
    if (online && isOnOfflinePage && !isNavigating && !isLoadingApp) {
      logger.log('info', 'Main', 'Network restored, reloading app');
      loadRetries = 0;
      loadApp();
    }

    return { success: true };
  });

  // Window controls
  ipcMain.handle('minimize-window', function () {
    if (mainWindow) mainWindow.minimize();
    return { success: true };
  });

  ipcMain.handle('maximize-window', function () {
    if (mainWindow) {
      if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
      } else {
        mainWindow.maximize();
      }
    }
    return { success: true };
  });

  ipcMain.handle('close-window', function () {
    closeToTray();
    return { success: true };
  });

  // Notifications
  ipcMain.handle('show-notification', function (event, data) {
    showNotification(data.title, data.body);
    return { success: true };
  });

  // Notification permission check
  ipcMain.handle('check-notification-permission', function () {
    var supported = Notification.isSupported();
    var status = 'unknown';

    if (!supported) {
      status = 'unsupported';
    } else if (process.platform === 'darwin') {
      // macOS: check via systemPreferences
      try {
        var notifStatus = systemPreferences.getMediaAccessStatus ? 'granted' : 'unknown';
        // On macOS, notifications are permission-managed by the OS
        // We can only check if Notification is supported and try to send
        status = 'granted'; // Assume granted if supported; macOS blocks silently
      } catch (e) {
        status = 'unknown';
      }
    } else if (process.platform === 'win32') {
      // Windows: notifications work if app model ID is set
      status = 'granted';
    } else {
      status = supported ? 'granted' : 'denied';
    }

    return { supported: supported, status: status, platform: process.platform };
  });

  // Open notification settings (OS-level)
  ipcMain.handle('open-notification-settings', async function () {
    if (process.platform === 'darwin') {
      // macOS: open System Settings > Notifications for this app
      try {
        // macOS Ventura+ uses System Settings
        await shell.openExternal('x-apple.systempreferences:com.apple.Notifications-Settings.extension');
      } catch (e) {
        // Fallback for older macOS
        try {
          await shell.openExternal('x-apple.systempreferences:com.apple.preference.notifications');
        } catch (e2) {
          logger.log('warn', 'Main', 'Could not open notification settings: ' + e2.message);
        }
      }
    } else if (process.platform === 'win32') {
      // Windows: open notification settings
      try {
        await shell.openExternal('ms-settings:notifications');
      } catch (e) {
        logger.log('warn', 'Main', 'Could not open notification settings: ' + e.message);
      }
    }
    return { success: true };
  });

  // Test notification (for verifying permission works)
  ipcMain.handle('test-notification', function () {
    try {
      showNotification('Talio Notifications', 'Notifications are working! You will receive updates for messages, tasks, and more.');
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Restart app (for crash recovery)
  ipcMain.handle('restart-app', function () {
    logger.log('info', 'Main', 'Restart requested');
    crashCount = 0;
    requestControlledShutdown('restart', { relaunch: true });
    return { success: true };
  });

  // Welcome screen completed
  ipcMain.handle('welcome-complete', function () {
    logger.log('info', 'Main', 'Welcome screen completed');
    store.set('hasSeenWelcome', true);
    showLoader();
    // After showing loader, start loading the app
    clearTimeout(loaderTimer);
    loaderTimer = setTimeout(loadApp, 1000);
    return { success: true };
  });

  // Load app (for offline page retry)
  ipcMain.handle('load-app', function () {
    logger.log('info', 'Main', 'Load app requested from offline page');
    if (isLoadingApp || isNavigating) {
      logger.log('info', 'Main', 'load-app debounced — already loading/navigating');
      return { success: false, reason: 'debounced' };
    }
    loadRetries = 0;
    loadApp();
    return { success: true };
  });

  // Check connectivity from renderer (avoids CORS issues on file:// pages)
  ipcMain.handle('check-connectivity', async function () {
    try {
      const https = require('https');
      return await new Promise(function (resolve) {
        const req = https.request({
          hostname: 'app.talio.in',
          port: 443,
          path: '/api/health',
          method: 'HEAD',
          timeout: 10000
        }, function (res) {
          resolve(res.statusCode < 500);
        });
        req.on('error', function () { resolve(false); });
        req.on('timeout', function () { req.destroy(); resolve(false); });
        req.end();
      });
    } catch (e) {
      return false;
    }
  });

  // Get all connected displays for multi-monitor screen sharing
  ipcMain.handle('get-displays', function () {
    const displays = screen.getAllDisplays();
    const primaryDisplay = screen.getPrimaryDisplay();

    return displays.map(function (display, index) {
      const isPrimary = display.id === primaryDisplay.id;
      return {
        id: display.id,
        label: isPrimary ? 'Primary Display' : ('Display ' + (index + 1)),
        bounds: display.bounds,
        workArea: display.workArea,
        scaleFactor: display.scaleFactor,
        rotation: display.rotation,
        isPrimary: isPrimary
      };
    });
  });

  // Get desktop sources via main process desktopCapturer (for renderer IPC)
  ipcMain.handle('get-desktop-sources', async function (event, options) {
    try {
      return await getDesktopSources(options);
    } catch (error) {
      logger.log('error', 'Main', 'IPC get-desktop-sources failed: ' + error.message);
      return [];
    }
  });

  // Get desktop sources with JPEG data via main process desktopCapturer (for renderer IPC)
  ipcMain.handle('get-desktop-sources-for-capture', async function (event, options) {
    try {
      return await getDesktopSourcesWithJPEG(options);
    } catch (error) {
      logger.log('error', 'Main', 'IPC get-desktop-sources-for-capture failed: ' + error.message);
      return [];
    }
  });

  // Request screen share with source picker (Windows compatibility)
  ipcMain.handle('request-screen-share', async function () {
    try {
      logger.log('info', 'Main', 'Screen share requested');

      // Get all available sources via main process desktopCapturer
      const sources = await getDesktopSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 },
        fetchWindowIcons: true
      });

      if (sources.length === 0) {
        logger.log('warn', 'Main', 'No screen sources available');
        return { success: false, error: 'No screens or windows available' };
      }

      // On Windows, we need to show our own picker since getDisplayMedia doesn't work well
      if (process.platform === 'win32') {
        // Return sources for the renderer to show a picker UI
        return {
          success: true,
          requiresPicker: true,
          sources: sources.map(function (source) {
            return {
              id: source.id,
              name: source.name,
              thumbnail: source.thumbnail,
              appIcon: source.appIcon || null,
              display_id: source.display_id,
              isScreen: source.id.startsWith('screen:')
            };
          })
        };
      }

      // On macOS, return the sources and let navigator.mediaDevices.getDisplayMedia handle it
      return {
        success: true,
        requiresPicker: false,
        sources: sources.map(function (source) {
          return {
            id: source.id,
            name: source.name,
            thumbnail: source.thumbnail,
            appIcon: source.appIcon || null,
            display_id: source.display_id,
            isScreen: source.id.startsWith('screen:')
          };
        })
      };
    } catch (error) {
      logger.log('error', 'Main', 'Screen share request failed: ' + error.message);
      return { success: false, error: error.message };
    }
  });

  // Get screen share stream for a specific source
  ipcMain.handle('get-screen-share-stream', async function (event, sourceId) {
    try {
      logger.log('info', 'Main', 'Getting screen share stream for source: ' + sourceId);
      // Return the source ID to be used with getUserMedia constraints
      return {
        success: true,
        sourceId: sourceId,
        constraints: {
          audio: {
            mandatory: {
              chromeMediaSource: 'desktop',
              chromeMediaSourceId: sourceId
            }
          },
          video: {
            mandatory: {
              chromeMediaSource: 'desktop',
              chromeMediaSourceId: sourceId,
              minWidth: 1280,
              maxWidth: 1920,
              minHeight: 720,
              maxHeight: 1080,
              minFrameRate: 15,
              maxFrameRate: 30
            }
          }
        }
      };
    } catch (error) {
      logger.log('error', 'Main', 'Get screen share stream failed: ' + error.message);
      return { success: false, error: error.message };
    }
  });

  // ── Title Bar Color IPC ────────────────────────────────────────────
  ipcMain.handle('set-title-bar-color', function (event, bgColor) {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      var parsed = parseRGBColor(bgColor);
      if (!parsed) return;
      // Determine if background is dark (luminance check)
      var lum = parsed.r * 0.299 + parsed.g * 0.587 + parsed.b * 0.114;
      var isDark = lum < 128;
      var hexColor = rgbToHex(parsed.r, parsed.g, parsed.b);
      // On Windows use transparent overlay so controls blend with app
      var overlayColor = process.platform === 'win32' ? '#00000000' : hexColor;
      mainWindow.setTitleBarOverlay({
        color: overlayColor,
        symbolColor: isDark ? '#e4e4e7' : '#71717a',
        height: process.platform === 'win32' ? 32 : 40
      });
      mainWindow.setBackgroundColor(hexColor);
    } catch (e) {
      // Silently ignore color parse failures
    }
  });

  // ── Update IPC ──────────────────────────────────────────────────────
  var _updateCheckInProgress = false;
  ipcMain.handle('check-for-update', async function (event, options) {
    // Prevent duplicate concurrent calls
    if (_updateCheckInProgress) {
      logger.log('info', 'Updater', 'Update check already in progress — skipping duplicate');
      return { success: false, error: 'Check already in progress' };
    }
    _updateCheckInProgress = true;
    logger.log('info', 'Updater', 'Manual update check requested');
    sendUpdateStatus('checking');
    try {
      var response = await fetch(MIN_VERSION_CHECK_URL, {
        headers: { 'x-app-version': app.getVersion() },
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      var data = await response.json();
      var latest = data.latestVersion;
      var current = app.getVersion();
      if (latest && compareVersions(current, latest) < 0) {
        sendUpdateStatus('available', { version: latest, latestVersion: latest });
        return { success: true, updateAvailable: true, latestVersion: latest };
      } else {
        sendUpdateStatus('up-to-date', { version: current, latestVersion: latest || current });
        return { success: true, updateAvailable: false, latestVersion: latest || current };
      }
    } catch (err) {
      logger.log('warn', 'Updater', 'Version check failed: ' + err.message);
      sendUpdateStatus('error', { message: err.message });
      return { success: false, error: err.message };
    } finally {
      _updateCheckInProgress = false;
    }
  });

  // Start the in-app download and install process
  ipcMain.handle('start-update', async function (event, version) {
    logger.log('info', 'Updater', 'In-app update requested for v' + version);
    if (!version) {
      return { success: false, error: 'No version specified' };
    }
    showUpdateScreenAndDownload(version, false);
    return { success: true };
  });

  // Retry a failed update download
  ipcMain.handle('retry-update', async function () {
    logger.log('info', 'Updater', 'Retry update requested for v' + currentUpdateVersion);
    if (!currentUpdateVersion) {
      return { success: false, error: 'No update version to retry' };
    }
    isDownloadingUpdate = false;
    // Re-show the update screen and start download
    showUpdateScreenAndDownload(currentUpdateVersion, false);
    return { success: true };
  });
}

/**
 * Handle authentication
 */
function handleAuthentication(data) {
  if (!data || !data.token || !data.user) {
    logger.log('warn', 'Main', 'Invalid auth data');
    return;
  }

  // Store auth data
  userData = data.user;
  store.set('userData', userData);
  store.set('authToken', data.token);
  isAuthenticated = true;
  desktopSession.start(data.token, userData.userId || userData._id || userData.id);

  logger.log('info', 'Main', 'Authenticated as ' + userData.email + ' (role: ' + userData.role + ')');

  // Initialize services
  screenshotService.initialize({
    userId: userData.userId || userData._id,
    employeeId: userData.employeeId,
    role: userData.role,
    token: data.token,
    mainWindow: mainWindow,
    getDesktopSources: getDesktopSourcesWithJPEG,
    assetCode: process.env.TALIO_COMPANY_ASSET_CODE,
    showAssetSharing: require('./assetSharing').showAssetSharing,
    checkPermission: checkScreenRecordingPermission,
    onPermissionError: function (message) {
      showNotification('Screen Recording Permission Required', message);
      if (process.platform === 'darwin') {
        // Open System Preferences and start the watcher
        promptScreenRecordingPermission(mainWindow);
        startScreenPermissionWatcher();
      } else if (process.platform === 'win32') {
        // On Windows, show guidance dialog for capture failures
        dialog.showMessageBox(mainWindow, {
          type: 'warning',
          title: 'Screen Capture Issue',
          message: 'Talio is unable to capture your screen.',
          detail: 'This can happen if:\n• An antivirus or security software is blocking screen capture\n• You are using Remote Desktop — try allowing clipboard/display capture in RDP settings\n• Try running Talio as Administrator (right-click → Run as administrator)\n\nIf the issue persists, please contact your IT administrator.',
          buttons: ['OK'],
          defaultId: 0
        });
      }
    }
  });

  // Initialize socket
  socketHandler.initialize(userData.userId || userData._id, data.token);

  // Setup socket callbacks
  socketHandler.on('screenshotRequest', function () {
    screenshotService.manualCapture();
  });

  socketHandler.on('notification', function (notif) {
    showNotification(notif.title, notif.message || notif.body, { url: notif.url });
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('notification', notif);
    }
  });

  socketHandler.on('gameInvite', function (data) {
    showNotification('🎮 Game Invite!', (data.fromName || 'Someone') + ' wants to play Tic-Tac-Toe', { urgency: 'critical' });
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('game-invite', data);
    }
  });


  // Forward attendance updates to the renderer so the webview refreshes its UI
  socketHandler.on('attendanceUpdate', function (data) {
    desktopSession.pulse();
    logger.log('debug', 'Main', 'Attendance update received, forwarding to renderer');
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('attendance-update', data);
    }

    // Gate screenshot capture on clock-in/out status
    if (data && userData && userData.role !== 'admin') {
      var eventType = data.type || data.eventType || '';
      if (eventType === 'check-in' || eventType === 'checkin') {
        logger.log('info', 'Main', 'Attendance check-in detected — starting screenshot capture');
        screenshotService.setClockedIn(true);
      } else if (eventType === 'check-out' || eventType === 'checkout') {
        logger.log('info', 'Main', 'Attendance check-out detected — stopping screenshot capture');
        screenshotService.setClockedIn(false);
      }
    }
  });

  // Dedicated attendance check-in/out socket events for screenshot gating
  socketHandler.on('attendanceCheckIn', function (data) {
    desktopSession.pulse();
    logger.log('info', 'Main', 'Socket: attendance-check-in — starting screenshot capture');
    screenshotService.setClockedIn(true);
  });

  socketHandler.on('attendanceCheckOut', function (data) {
    desktopSession.pulse();
    logger.log('info', 'Main', 'Socket: attendance-check-out — stopping screenshot capture');
    screenshotService.setClockedIn(false);
  });

  socketHandler.on('forceRefresh', function () {
    if (mainWindow && !mainWindow.isDestroyed()) {
      logger.log('info', 'Main', 'Force refresh - soft reload');
      setTimeout(function () {
        try { mainWindow.webContents.reload(); } catch (e) { /* ignore */ }
      }, 1000);
    }
  });

  socketHandler.on('triggerUpdateCheck', function () {
    logger.log('info', 'Main', 'Server requested update check');
    checkForUpdates();
  });

  socketHandler.on('connect', function () {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('socket-status', { connected: true });
    }
  });

  socketHandler.on('disconnect', function () {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('socket-status', { connected: false });
    }
  });

  // Determine whether normal capture or an optional sharing offer applies.
  if (screenshotService.shouldCapture()) {
    // Check attendance status via API to determine if user is currently clocked in
    checkAttendanceAndStartCapture(data.token, userData.userId || userData._id);
  } else {
    logger.log('info', 'Main', 'Admin user - screen capture disabled');
  }

  // Update tray menu
  updateTrayMenu();
}

/**
 * Check current attendance status and start capture if clocked in.
 * Called on login/app reopen to determine initial capture state.
 * Retries with increasing delay since attendance data may take time to reflect.
 */
async function checkAttendanceAndStartCapture(token, userId, attempt, revision = screenshotService.attendanceRevision) {
  // An explicit attendance event or reauthentication supersedes all startup retries.
  const current = () => isAuthenticated && token === screenshotService.token && revision === screenshotService.attendanceRevision;
  if (!current()) return;
  attempt = attempt || 1;
  var MAX_ATTEMPTS = 3;
  // Delays: 1st attempt = 2s, 2nd = 8s, 3rd = 20s (gives attendance time to reflect)
  var DELAYS = [2000, 8000, 20000];

  // If a socket event already set clocked-in (e.g., between retries), skip the API check
  if (attempt > 1 && screenshotService.getClockedIn()) {
    logger.log('info', 'Main', 'Already clocked in (set by socket event), skipping retry');
    return;
  }

  try {
    logger.log('info', 'Main', 'Checking attendance status (attempt ' + attempt + '/' + MAX_ATTEMPTS + ')...');
    var response = await require('node-fetch')(APP_URL + '/api/activity/clock-status', {
      method: 'GET',
      headers: {
        'Authorization': 'Bearer ' + token,
        'Content-Type': 'application/json'
      }
    });

    if (!current()) return;
    if (response.ok) {
      var result = await response.json();
      if (!current()) return;
      if (!result.success || typeof result.isClockedIn !== 'boolean') throw new Error('Invalid clock status');
      var isClockedIn = result.isClockedIn;
      logger.log('info', 'Main', 'Attendance status: clocked in = ' + isClockedIn + ' (attempt ' + attempt + ')');

      if (isClockedIn) {
        screenshotService.setClockedIn(true);
      } else if (attempt < MAX_ATTEMPTS) {
        // Not clocked in yet — retry after delay (state may be propagating)
        logger.log('info', 'Main', 'Not clocked in yet, will retry in ' + (DELAYS[attempt] / 1000) + 's...');
        setTimeout(function () {
          checkAttendanceAndStartCapture(token, userId, attempt + 1, revision);
        }, DELAYS[attempt]);
      } else {
        // All retries exhausted — user is genuinely not clocked in
        logger.log('info', 'Main', 'No active attendance after ' + MAX_ATTEMPTS + ' checks');
        screenshotService.setClockedIn(false);
        void screenshotService.offerAssetSharing();
      }
    } else if (attempt < MAX_ATTEMPTS) {
      logger.log('warn', 'Main', 'Attendance status check failed (HTTP ' + response.status + '), retrying in ' + (DELAYS[attempt] / 1000) + 's...');
      setTimeout(function () {
        checkAttendanceAndStartCapture(token, userId, attempt + 1, revision);
      }, DELAYS[attempt]);
    } else {
      logger.log('warn', 'Main', 'Attendance status check failed after ' + MAX_ATTEMPTS + ' attempts, defaulting to not clocked in');
      screenshotService.setClockedIn(false, false);
    }
  } catch (error) {
    if (!current()) return;
    if (attempt < MAX_ATTEMPTS) {
      logger.log('warn', 'Main', 'Attendance check error: ' + error.message + ', retrying in ' + (DELAYS[attempt] / 1000) + 's...');
      setTimeout(function () {
        checkAttendanceAndStartCapture(token, userId, attempt + 1, revision);
      }, DELAYS[attempt]);
    } else {
      logger.log('error', 'Main', 'Attendance status check failed after ' + MAX_ATTEMPTS + ' attempts: ' + error.message);
      screenshotService.setClockedIn(false, false);
    }
  }
}

/**
 * Handle logout
 */
function handleLogout() {
  desktopSession.stop();
  logger.log('info', 'Main', 'User logged out');

  screenshotService.reset();
  socketHandler.reset();

  store.delete('userData');
  store.delete('authToken');

  isAuthenticated = false;
  userData = null;

  updateTrayMenu();
}

/**
 * Create system tray
 */
function createTray() {
  const icon = getTrayIcon();
  tray = new Tray(icon);
  tray.setToolTip('Talio');

  updateTrayMenu();

  tray.on('click', function () {
    revealMainWindow();
  });

  logger.log('info', 'Main', 'Tray created');
}

/**
 * Update tray context menu
 */
function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  var menuItems = [
    { label: 'Open Talio', click: revealMainWindow },
    { label: 'Start at login', type: 'checkbox', checked: store.get('autoLaunch') === true,
      enabled: app.isPackaged, click: item => initAutoLaunch(item.checked) },
    { label: recoveryPaused ? 'Crash recovery paused' : 'Reopen after a crash',
      type: 'checkbox', checked: !recoveryPaused && store.get('recoverCrashes', true),
      enabled: app.isPackaged && !recoveryPaused, click: item => {
        store.set('recoverCrashes', item.checked);
        if (item.checked) launchGuardian();
        else stopGuardian();
      } },
    { label: 'Desktop: ' + desktopSession.status(), enabled: false },
    { type: 'separator' }
  ];

  if (isAuthenticated && userData) {
    menuItems.push({ label: 'Logged in as: ' + (userData.email || 'Unknown'), enabled: false });
    if (screenshotService.assetCode && screenshotService.shouldCapture()) {
      menuItems.push({ label: 'Share screenshots while clocked out…', click: async () => {
        if (screenshotService.assetSession) return;
        if (!await screenshotService.offerAssetSharing(true)) {
          showNotification('Screenshot sharing not started', 'Optional sharing is available only while clocked out on eligible company laptops during office hours.');
        }
      } });
    }

    menuItems.push({ type: 'separator' });
  }

  menuItems.push(
    { label: 'Talio v' + app.getVersion(), enabled: false },
    { label: 'Quit Talio', click: () => app.quit() }
  );

  var contextMenu = Menu.buildFromTemplate(menuItems);
  tray.setContextMenu(contextMenu);
}

/**
 * Show desktop notification with click-to-navigate support
 * @param {string} title - Notification title
 * @param {string} body - Notification body text
 * @param {Object} options - Options: silent, urgency, url
 */
function showNotification(title, body, options) {
  if (!Notification.isSupported()) return;

  try {
    // Use 256px icon for notifications (better rendering on all platforms)
    var notifIconPath = path.join(__dirname, '..', 'build', 'icon-256.png');
    var notifIcon;
    try { notifIcon = nativeImage.createFromPath(notifIconPath); } catch (e) { notifIcon = getAppIcon(); }

    var notification = new Notification({
      title: title || 'Talio',
      body: body || '',
      icon: notifIcon,
      silent: options?.silent || false,
      urgency: options?.urgency || 'normal',
      timeoutType: 'default'
    });

    // Click notification → focus window and navigate to URL if provided
    notification.on('click', function () {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();

        // Navigate to specific page if URL is provided
        if (options?.url) {
          var targetUrl = options.url.startsWith('http') ? options.url : APP_URL + options.url;
          mainWindow.webContents.loadURL(targetUrl).catch(function (err) {
            logger.log('warn', 'Main', 'Notification navigate failed: ' + err.message);
          });
        }
      }
    });

    notification.show();

    // Update macOS dock badge count
    if (process.platform === 'darwin' && !options?.silent) {
      var currentBadge = app.getBadgeCount() || 0;
      app.setBadgeCount(currentBadge + 1);
    }
  } catch (e) {
    logger.log('warn', 'Main', 'Failed to show notification: ' + e.message);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// UPDATE SYSTEM (in-app download & install)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Setup periodic update version checks via the min-version API.
 * When an update is found, sends IPC status + shows a native notification.
 */
function setupAutoUpdater() {
  logger.log('info', 'Updater', 'Update checker configured - version: ' + app.getVersion() + ', platform: ' + process.platform + ', arch: ' + process.arch);

  // Schedule periodic update checks
  updateCheckTimer = setInterval(function () {
    checkForUpdates();
  }, UPDATE_CHECK_INTERVAL);
}

/**
 * Send update status to the renderer via IPC
 */
function sendUpdateStatus(status, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update-status', { status: status, ...data });
  }
}

/**
 * Send a postMessage to the update.html page (for progress UI)
 */
function sendUpdatePageMessage(data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.executeJavaScript(
      'window.postMessage(' + JSON.stringify(data) + ', "*");'
    ).catch(function () { /* page may not be ready yet */ });
  }
}

/**
 * Get the platform-appropriate asset filename for the current system.
 */
function getUpdateAssetName(version) {
  if (process.platform === 'darwin') {
    var arch = process.arch === 'x64' ? 'x64' : 'arm64';
    return 'Talio-' + version + '-' + arch + '.dmg';
  } else if (process.platform === 'win32') {
    return 'Talio.Setup.' + version + '.exe';
  }
  return null;
}

/**
 * Download a file from a URL with progress tracking.
 * Follows redirects (GitHub release assets redirect to S3).
 * Returns a promise that resolves with the local file path.
 */
function downloadFile(url, destPath, onProgress) {
  return new Promise(function (resolve, reject) {
    var file = fs.createWriteStream(destPath);
    var startTime = Date.now();
    var receivedBytes = 0;

    function doRequest(requestUrl) {
      var urlObj = new URL(requestUrl);
      var options = {
        hostname: urlObj.hostname,
        path: urlObj.pathname + urlObj.search,
        headers: { 'User-Agent': 'Talio-Desktop-Updater' }
      };

      https.get(options, function (response) {
        // Follow redirects (301, 302, 303, 307, 308)
        if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          response.resume(); // Consume response to free up memory
          doRequest(response.headers.location);
          return;
        }

        if (response.statusCode !== 200) {
          file.close();
          fs.unlink(destPath, function () { });
          reject(new Error('Download failed with HTTP ' + response.statusCode));
          return;
        }

        var totalBytes = parseInt(response.headers['content-length'], 10) || 0;

        response.on('data', function (chunk) {
          receivedBytes += chunk.length;
          var elapsed = (Date.now() - startTime) / 1000;
          var bytesPerSecond = elapsed > 0 ? receivedBytes / elapsed : 0;
          var percent = totalBytes > 0 ? (receivedBytes / totalBytes) * 100 : 0;

          if (onProgress) {
            onProgress({
              percent: percent,
              bytesPerSecond: bytesPerSecond,
              transferred: receivedBytes,
              total: totalBytes
            });
          }
        });

        response.pipe(file);

        file.on('finish', function () {
          file.close(function () {
            resolve(destPath);
          });
        });

        response.on('error', function (err) {
          file.close();
          fs.unlink(destPath, function () { });
          reject(err);
        });
      }).on('error', function (err) {
        file.close();
        fs.unlink(destPath, function () { });
        reject(err);
      });
    }

    file.on('error', function (err) {
      fs.unlink(destPath, function () { });
      reject(err);
    });

    doRequest(url);
  });
}

/**
 * Show the update progress screen (update.html) and start downloading.
 */
async function showUpdateScreenAndDownload(latestVersion, isForced) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (isDownloadingUpdate) {
    logger.log('warn', 'Updater', 'Download already in progress, ignoring');
    return;
  }

  isDownloadingUpdate = true;
  currentUpdateVersion = latestVersion;

  // Stop any in-progress navigation and cancel pending timers
  try { mainWindow.webContents.stop(); } catch (e) { /* ignore */ }
  clearTimeout(loaderTimer);
  clearTimeout(loadTimeout);
  clearTimeout(navigationSafetyTimer);
  clearTimeout(pendingReloadTimeout);
  isLoadingApp = false;
  isNavigating = false;

  // Load the update progress page
  var updateHtmlPath = path.join(__dirname, 'update.html');
  logger.log('info', 'Updater', 'Loading update screen for v' + latestVersion);

  try {
    await mainWindow.loadFile(updateHtmlPath);
  } catch (e) {
    logger.log('error', 'Updater', 'Failed to load update.html: ' + e.message);
    isDownloadingUpdate = false;
    return;
  }

  mainWindow.show();
  mainWindow.focus();

  // Brief delay to ensure update.html script has initialized its message listener
  await new Promise(function (resolve) { setTimeout(resolve, 300); });

  // Send version info to the page
  var current = app.getVersion();
  sendUpdatePageMessage({ type: 'update-versions', current: current, latest: latestVersion });

  // Start the download
  await performUpdateDownload(latestVersion);
}

/**
 * Perform the actual download and installation of the update.
 */
async function performUpdateDownload(latestVersion) {
  var assetName = getUpdateAssetName(latestVersion);
  if (!assetName) {
    logger.log('error', 'Updater', 'Unsupported platform for update: ' + process.platform);
    sendUpdatePageMessage({ type: 'update-error', message: 'Unsupported platform: ' + process.platform });
    isDownloadingUpdate = false;
    return;
  }

  var downloadUrl = GITHUB_RELEASES_URL + '/v' + latestVersion + '/' + assetName;
  var tempDir = app.getPath('temp');
  var destPath = path.join(tempDir, assetName);

  logger.log('info', 'Updater', 'Downloading update from: ' + downloadUrl);
  logger.log('info', 'Updater', 'Saving to: ' + destPath);

  try {
    // Clean up any previous partial download
    try { fs.unlinkSync(destPath); } catch (e) { /* file may not exist */ }

    await downloadFile(downloadUrl, destPath, function (progress) {
      sendUpdatePageMessage({
        type: 'update-progress',
        percent: progress.percent,
        bytesPerSecond: progress.bytesPerSecond,
        transferred: progress.transferred,
        total: progress.total
      });
    });

    logger.log('info', 'Updater', 'Download complete: ' + destPath);

    // Verify file exists and has content
    sendUpdatePageMessage({ type: 'update-verifying' });
    var stats = fs.statSync(destPath);
    if (stats.size < 1024) {
      throw new Error('Downloaded file is too small (' + stats.size + ' bytes), may be corrupt');
    }
    logger.log('info', 'Updater', 'File verified: ' + stats.size + ' bytes');

    // Signal download complete
    sendUpdatePageMessage({ type: 'update-downloaded' });

    // Brief pause so user sees "Download complete" before install starts
    await new Promise(function (resolve) { setTimeout(resolve, 1500); });

    // Install the update
    sendUpdatePageMessage({ type: 'update-installing' });
    logger.log('info', 'Updater', 'Installing update: ' + destPath);

    if (process.platform === 'darwin') {
      // ── macOS: Mount DMG, copy .app, unmount, relaunch ──────────────
      var appExePath = app.getPath('exe'); // e.g. /Applications/Talio.app/Contents/MacOS/Talio
      var appBundlePath = path.resolve(appExePath, '..', '..', '..'); // /Applications/Talio.app
      var appBundleName = path.basename(appBundlePath); // Talio.app
      var installDir = path.dirname(appBundlePath); // /Applications
      var mountPoint = null;

      logger.log('info', 'Updater', 'Current app bundle: ' + appBundlePath);
      logger.log('info', 'Updater', 'Install directory: ' + installDir);

      try {
        // Phase B: Mount the DMG programmatically
        logger.log('info', 'Updater', 'Mounting DMG...');
        mountPoint = await attachDmg(destPath);

        logger.log('info', 'Updater', 'DMG mounted at: ' + mountPoint);

        // Find the .app inside the mounted volume
        var mountContents = fs.readdirSync(mountPoint);
        var newApp = mountContents.find(function (f) { return f.endsWith('.app'); });
        if (!newApp) {
          throw new Error('No .app bundle found in mounted DMG');
        }
        var newAppPath = path.join(mountPoint, newApp);
        logger.log('info', 'Updater', 'Found app in DMG: ' + newAppPath);

        // Reject unsigned, wrong-team or unstable helper identities BEFORE
        // replacing the installed app. Future updates must retain TCC identity.
        await verifyMacApp(newAppPath);
        logger.log('info', 'Updater', 'Verified stable Talio Developer ID and helper signatures');

        // Phase C & F: Copy the new .app to the install directory
        var targetPath = path.join(installDir, appBundleName);
        var hasWriteAccess = false;
        try { fs.accessSync(installDir, fs.constants.W_OK); hasWriteAccess = true; } catch (e) { /* no access */ }

        if (hasWriteAccess) {
          // Direct copy — user has write access to install directory
          logger.log('info', 'Updater', 'Copying app (direct write access)...');
          await new Promise(function (resolve, reject) {
            var rm = spawn('/bin/rm', ['-rf', targetPath]);
            rm.on('close', function (rmCode) {
              if (rmCode !== 0) { reject(new Error('Failed to remove old app (code ' + rmCode + ')')); return; }
              var cp = spawn('/bin/cp', ['-R', newAppPath, targetPath]);
              cp.on('close', function (cpCode) {
                if (cpCode === 0) resolve();
                else reject(new Error('Failed to copy new app (code ' + cpCode + ')'));
              });
              cp.on('error', reject);
            });
            rm.on('error', reject);
          });
        } else {
          // Phase F: Request admin privileges via AppleScript authorization dialog
          logger.log('info', 'Updater', 'Requesting admin privileges for installation...');
          var shellCmd = '/bin/rm -rf ' + shellQuote(targetPath) + ' && /bin/cp -R ' + shellQuote(newAppPath) + ' ' + shellQuote(targetPath);
          await new Promise(function (resolve, reject) {
            var child = spawn('/usr/bin/osascript', ['-e',
              'do shell script ' + JSON.stringify(shellCmd) + ' with administrator privileges'
            ]);
            var stderr = '';
            child.stderr.on('data', function (d) { stderr += d.toString(); });
            child.on('close', function (code) {
              if (code === 0) resolve();
              else reject(new Error('Installation cancelled or failed' + (stderr ? ': ' + stderr.trim() : '')));
            });
            child.on('error', reject);
          });
        }

        logger.log('info', 'Updater', 'App copied successfully to ' + targetPath);

      } finally {
        // Phase D: Unmount the DMG and clean up
        if (mountPoint) {
          logger.log('info', 'Updater', 'Unmounting DMG...');
          try {
            await new Promise(function (resolve) {
              var child = spawn('/usr/bin/hdiutil', ['detach', mountPoint, '-quiet', '-force']);
              child.on('close', resolve);
              child.on('error', function () { resolve(); });
            });
          } catch (e) { logger.log('warn', 'Updater', 'DMG unmount warning: ' + e.message); }
        }
        // Clean up downloaded DMG
        try { fs.unlinkSync(destPath); } catch (e) { /* ok */ }
      }

      sendUpdatePageMessage({ type: 'update-complete' });
      logger.log('info', 'Updater', 'Update installed successfully. Relaunching...');

      setTimeout(function () {
        requestControlledShutdown('update', { relaunch: true, forceExitAfterMs: 12000 });
      }, 1500);

    } else if (process.platform === 'win32') {
      // ── Windows: Quit app, run NSIS installer silently, auto-relaunch ──
      sendUpdatePageMessage({ type: 'update-complete' });
      logger.log('info', 'Updater', 'Preparing Windows update...');

      var appExePath = process.execPath;
      var batchPath = path.join(app.getPath('temp'), 'talio-update.bat');
      var batch = '@echo off\r\n' +
        // Wait for the Electron process to fully exit (poll by PID)
        ':wait\r\n' +
        'tasklist /FI "PID eq ' + process.pid + '" 2>NUL | find /I "' + process.pid + '" >NUL\r\n' +
        'if "%ERRORLEVEL%"=="0" (\r\n' +
        '    timeout /t 1 /nobreak >NUL\r\n' +
        '    goto wait\r\n' +
        ')\r\n' +
        // Extra delay for file handles to fully release
        'timeout /t 2 /nobreak >NUL\r\n' +
        // Run the NSIS installer silently (/S flag)
        'start /wait "" "' + destPath + '" /S\r\n' +
        // Launch the updated app from the same install path
        'start "" "' + appExePath + '"\r\n' +
        // Self-delete the batch file
        'del "%~f0"\r\n';

      fs.writeFileSync(batchPath, batch);
      spawn('cmd.exe', ['/c', batchPath], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      }).unref();

      logger.log('info', 'Updater', 'Update script launched, exiting app for installation...');
      setTimeout(function () {
        requestControlledShutdown('update', { forceExitAfterMs: 15000 });
      }, 1500);
    }
  } catch (error) {
    logger.log('error', 'Updater', 'Update download/install failed: ' + error.message);
    sendUpdatePageMessage({
      type: 'update-error',
      message: error.message || 'Download failed. Please check your connection and try again.'
    });
    isDownloadingUpdate = false;
  }
}

/**
 * Check for updates by querying the min-version API.
 * If outdated, show a notification to the user.
 */
async function checkForUpdates() {
  logger.log('info', 'Updater', 'checkForUpdates called');
  sendUpdateStatus('checking');

  try {
    var response = await fetch(MIN_VERSION_CHECK_URL, {
      headers: { 'x-app-version': app.getVersion() },
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) throw new Error('HTTP ' + response.status);
    var data = await response.json();
    var latest = data.latestVersion;
    var current = app.getVersion();

    if (latest && compareVersions(current, latest) < 0) {
      logger.log('info', 'Updater', 'Update available: v' + latest + ' (current: v' + current + ')');
      sendUpdateStatus('available', { version: latest, latestVersion: latest });

      // Show native notification
      showNotification(
        '🔄 Update Available',
        'Talio Desktop v' + latest + ' is available. Go to App Info to update.',
        { silent: true }
      );
    } else {
      logger.log('info', 'Updater', 'Up to date (current: v' + current + ', latest: v' + (latest || current) + ')');
      sendUpdateStatus('up-to-date', { version: current, latestVersion: latest || current });
    }
  } catch (error) {
    logger.log('warn', 'Updater', 'Update check failed: ' + error.message);
    sendUpdateStatus('error', { message: error.message });
  }
}

/**
 * Check if the current version is below the minimum required version.
 * If so, block the app and start the in-app update download.
 */
async function checkForceUpdate() {
  try {
    var response = await fetch(MIN_VERSION_CHECK_URL, {
      headers: { 'x-app-version': app.getVersion() },
      // A stalled connection/body must not leave the app on its loader forever.
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) {
      logger.log('warn', 'Updater', 'Min version check failed: HTTP ' + response.status);
      return false;
    }

    var data = await response.json();
    var minVersion = data.minVersion;
    var latestVersion = data.latestVersion;
    var currentVersion = app.getVersion();

    if (!minVersion) {
      logger.log('info', 'Updater', 'No minimum version enforced');
      return false;
    }

    logger.log('info', 'Updater', 'Min version: ' + minVersion + ', Current: ' + currentVersion);

    if (compareVersions(currentVersion, minVersion) < 0) {
      logger.log('warn', 'Updater', 'App version is below minimum! Starting forced update.');
      // Use latestVersion if available, otherwise fall back to minVersion
      var targetVersion = latestVersion || minVersion;
      showUpdateRequiredScreen(currentVersion, targetVersion, data.message);
      return true;
    }

    return false;
  } catch (error) {
    logger.log('warn', 'Updater', 'Force update check failed: ' + error.message);
    return false;
  }
}

/**
 * Compare two semver version strings.
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
function compareVersions(a, b) {
  var pa = a.split('.').map(Number);
  var pb = b.split('.').map(Number);
  for (var i = 0; i < 3; i++) {
    var na = pa[i] || 0;
    var nb = pb[i] || 0;
    if (na < nb) return -1;
    if (na > nb) return 1;
  }
  return 0;
}

/**
 * Show the "Update Required" blocking screen with an "Update Now" button
 * that starts the in-app download.
 */
function showUpdateRequiredScreen(currentVersion, targetVersion, serverMessage) {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  // Stop any in-progress navigation and cancel pending timers
  try { mainWindow.webContents.stop(); } catch (e) { /* ignore */ }
  clearTimeout(loaderTimer);
  clearTimeout(loadTimeout);
  clearTimeout(navigationSafetyTimer);
  clearTimeout(pendingReloadTimeout);
  isLoadingApp = false;
  isNavigating = false;

  var msg = serverMessage || 'A critical update is available. You must update to continue using Talio.';

  var html = '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Update Required - Talio</title>' +
    '<link href="https://fonts.googleapis.com/css2?family=Raleway:wght@400;500;600;700;800&display=swap" rel="stylesheet">' +
    '<style>' +
    '*{margin:0;padding:0;box-sizing:border-box}' +
    'body{font-family:Raleway,-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;background:#09090b;color:#f4f4f5;color-scheme:dark;height:100vh;display:flex;align-items:center;justify-content:center;-webkit-app-region:drag;user-select:none}' +
    '.c{text-align:center;max-width:440px;padding:40px;animation:fadeIn .5s ease-out}' +
    '@keyframes fadeIn{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:translateY(0)}}' +
    '.shield{width:80px;height:80px;margin:0 auto 28px;background:linear-gradient(135deg,#FEE2E2,#FECACA);border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:36px;animation:pulse 2s ease-in-out infinite}' +
    '@keyframes pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.05)}}' +
    'h1{font-size:24px;font-weight:700;color:#fca5a5;margin-bottom:10px}' +
    'p{font-size:14px;color:#a1a1aa;line-height:1.6;margin-bottom:24px}' +
    '.vr{display:flex;align-items:center;justify-content:center;gap:12px;margin-bottom:28px}' +
    '.vb{padding:6px 16px;border-radius:20px;font-size:13px;font-weight:600}' +
    '.vo{background:#FEE2E2;color:#DC2626;text-decoration:line-through}' +
    '.va{color:#94A3B8;font-size:18px}' +
    '.vn{background:#D1FAE5;color:#059669}' +
    '.blocked{padding:14px 20px;background:#FEF3C7;border:1px solid #FDE68A;border-radius:12px;color:#92400E;font-size:13px;font-weight:500;margin-bottom:28px;display:flex;align-items:center;gap:8px}' +
    '.btn{-webkit-app-region:no-drag;padding:14px 36px;border-radius:12px;background:linear-gradient(135deg,#2563EB,#3B82F6);color:white;border:none;font-size:15px;font-weight:700;font-family:inherit;cursor:pointer;box-shadow:0 4px 14px rgba(59,130,246,0.35);transition:all .2s}' +
    '.btn:hover{transform:translateY(-1px);box-shadow:0 6px 20px rgba(59,130,246,0.45)}' +
    '.btn:active{transform:translateY(0)}' +
    '.note{margin-top:20px;font-size:12px;color:#94A3B8}' +
    '</style></head><body><div class="c">' +
    '<div class="shield">\u26a0\ufe0f</div>' +
    '<h1>Update Required</h1>' +
    '<p>' + escapeHtml(msg) + '</p>' +
    '<div class="vr"><span class="vb vo">v' + escapeHtml(currentVersion) + '</span><span class="va">\u2192</span><span class="vb vn">v' + escapeHtml(targetVersion) + '</span></div>' +
    '<div class="blocked">\ud83d\udeab App access is blocked until you update to the latest version.</div>' +
    '<button class="btn" id="updateBtn" onclick="startUpdate()">Update Now</button>' +
    '<p class="note">The update will download and install automatically.</p>' +
    '</div>' +
    '<script>' +
    'function startUpdate(){' +
    'document.getElementById("updateBtn").disabled=true;' +
    'document.getElementById("updateBtn").textContent="Starting update...";' +
    'if(window.electronAPI&&window.electronAPI.startUpdate){' +
    'window.electronAPI.startUpdate("' + escapeHtml(targetVersion) + '");' +
    '}' +
    '}' +
    '</script></body></html>';

  mainWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  mainWindow.show();
  mainWindow.focus();
}

/**
 * Escape HTML to prevent injection
 */
function escapeHtml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Parse CSS rgb/rgba color string into { r, g, b }
 */
function parseRGBColor(str) {
  if (!str) return null;
  // Handle hex
  var hexMatch = String(str).match(/^#([0-9a-f]{6})$/i);
  if (hexMatch) {
    return {
      r: parseInt(hexMatch[1].substr(0, 2), 16),
      g: parseInt(hexMatch[1].substr(2, 2), 16),
      b: parseInt(hexMatch[1].substr(4, 2), 16)
    };
  }
  // Handle rgb(r, g, b) / rgba(r, g, b, a)
  var rgbMatch = String(str).match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgbMatch) {
    return { r: parseInt(rgbMatch[1]), g: parseInt(rgbMatch[2]), b: parseInt(rgbMatch[3]) };
  }
  return null;
}

/**
 * Convert r, g, b values to hex color string
 */
function rgbToHex(r, g, b) {
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}

/**
 * Get app icon based on platform
 */
function getAppIcon() {
  var iconName = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  var iconPath = path.join(__dirname, '..', 'build', iconName);
  try {
    return nativeImage.createFromPath(iconPath);
  } catch (e) {
    return null;
  }
}

/**
 * Get tray icon (smaller, template for macOS)
 */
function getTrayIcon() {
  if (process.platform === 'darwin') {
    // Use template icon for macOS menu bar (automatically handles dark/light mode)
    var trayIconPath = path.join(__dirname, '..', 'build', 'trayIconTemplate.png');
    try {
      var icon = nativeImage.createFromPath(trayIconPath);
      icon.setTemplateImage(true);
      return icon;
    } catch (e) {
      return getAppIcon();
    }
  } else if (process.platform === 'linux') {
    // Linux uses regular PNG icon (tray/appindicator)
    var linuxIconPath = path.join(__dirname, '..', 'build', 'icon.png');
    try {
      var icon = nativeImage.createFromPath(linuxIconPath);
      return icon.resize({ width: 22, height: 22 });
    } catch (e) {
      return getAppIcon();
    }
  } else {
    // Windows uses regular icon
    return getAppIcon();
  }
}

// Set the default once, then respect login-item changes made in the OS or tray.
async function initAutoLaunch(requested) {
  if (!app.isPackaged) return;
  try {
    const enabled = await autoLauncher.isEnabled();
    const desired = requested ?? (store.has('autoLaunch') ? enabled : true);
    if (desired !== enabled) {
      if (desired) await autoLauncher.enable();
      else await autoLauncher.disable();
    }
    store.set('autoLaunch', await autoLauncher.isEnabled());
  } catch (error) {
    logger.log('warn', 'Main', 'Unable to update login item: ' + error.message);
    showNotification('Start at login', 'Check the Talio login item in system settings.');
  }
  updateTrayMenu();
}

// One visible, user-controllable crash helper per packaged application.
let guardian = null;
let recoveryPaused = false;
function launchGuardian() {
  if (!app.isPackaged || guardian || recoveryPaused || isQuitting || !store.get('recoverCrashes', true)) return;
  const script = path.join(process.resourcesPath, 'app.asar.unpacked', 'src', 'guardian.js');
  let child;
  try {
    child = spawn(process.execPath, [script], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    });
  } catch {
    recoveryPaused = true;
    logger.log('warn', 'Main', 'Crash recovery unavailable');
    updateTrayMenu();
    return;
  }
  guardian = child;
  child.on('error', () => logger.log('warn', 'Main', 'Crash recovery unavailable'));
  child.once('close', () => {
    if (guardian !== child) return;
    guardian = null;
    recoveryPaused = true;
    updateTrayMenu();
    showNotification('Crash recovery paused', 'Restart Talio to restore automatic recovery.');
  });
}

function stopGuardian() {
  // Only stop the child we started. Never signal a PID read from a file.
  const child = guardian;
  guardian = null;
  if (child?.connected) child.send('stop', error => { if (error) child.kill(); });
}

function isMaintenanceShutdownActive() {
  return shutdownMode === 'update' || shutdownMode === 'restart';
}

function performShutdownCleanup(reason) {
  if (shutdownCleanupCompleted) {
    return;
  }

  shutdownCleanupCompleted = true;
  logger.log('info', 'Main', 'Running shutdown cleanup for ' + reason);

  clearTimeout(loaderTimer);
  loaderTimer = null;
  clearTimeout(loadTimeout);
  loadTimeout = null;
  clearTimeout(navigationSafetyTimer);
  navigationSafetyTimer = null;
  clearTimeout(pendingReloadTimeout);
  pendingReloadTimeout = null;

  if (windowRecreateTimer) {
    clearTimeout(windowRecreateTimer);
    windowRecreateTimer = null;
  }

  if (launchWhitescreenTimeouts.length) {
    launchWhitescreenTimeouts.forEach(function (timer) {
      clearTimeout(timer);
    });
    launchWhitescreenTimeouts = [];
  }

  stopGuardian();
  desktopSession.stop();

  if (screenshotService && typeof screenshotService.stop === 'function') {
    screenshotService.stop();
  }

  if (socketHandler && typeof socketHandler.disconnect === 'function') {
    socketHandler.disconnect();
  }

  if (networkCheckInterval) {
    clearInterval(networkCheckInterval);
    networkCheckInterval = null;
  }

  if (whitescreenCheckInterval) {
    clearInterval(whitescreenCheckInterval);
    whitescreenCheckInterval = null;
  }

  stopScreenPermissionWatcher();

  if (updateCheckTimer) {
    clearInterval(updateCheckTimer);
    updateCheckTimer = null;
  }

  if (logger && typeof logger.shutdown === 'function') {
    logger.shutdown();
  }
}

function requestControlledShutdown(mode, options) {
  var shutdownOptions = options || {};

  shutdownMode = mode;
  isQuitting = true;
  shutdownCleanupCompleted = false;
  stopGuardian();
  desktopSession.pause('maintenance').catch(() => {});

  if (windowRecreateTimer) {
    clearTimeout(windowRecreateTimer);
    windowRecreateTimer = null;
  }

  if (shutdownOptions.relaunch) {
    app.relaunch();
  }

  if (shutdownFallbackTimer) {
    clearTimeout(shutdownFallbackTimer);
  }

  shutdownFallbackTimer = setTimeout(function () {
    performShutdownCleanup('forced-' + mode + '-shutdown');
    app.exit(0);
  }, shutdownOptions.forceExitAfterMs || 10000);

  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.close();
    } catch (error) {
      logger.log('warn', 'Main', 'Primary close during ' + mode + ' shutdown failed: ' + error.message);
    }

    setTimeout(function () {
      if (mainWindow && !mainWindow.isDestroyed()) {
        try {
          mainWindow.destroy();
        } catch (destroyError) {
          logger.log('warn', 'Main', 'Forced destroy during ' + mode + ' shutdown failed: ' + destroyError.message);
        }
      }

      app.quit();
    }, shutdownOptions.quitDelayMs || 150);

    return;
  }

  app.quit();
}

function shellQuote(value) {
  return "'" + String(value).split("'").join("'\\''") + "'";
}

function attachDmg(dmgPath) {
  return new Promise(function (resolve, reject) {
    var child = spawn('/usr/bin/hdiutil', ['attach', dmgPath, '-nobrowse', '-noautoopen', '-mountrandom', '/tmp', '-plist']);
    var stdout = '';
    var stderr = '';

    child.stdout.on('data', function (data) {
      stdout += data.toString();
    });

    child.stderr.on('data', function (data) {
      stderr += data.toString();
    });

    child.on('close', function (code) {
      if (code !== 0) {
        reject(new Error('Failed to mount DMG (code ' + code + '): ' + stderr.trim()));
        return;
      }

      var matches = Array.from(stdout.matchAll(/<key>mount-point<\/key>\s*<string>([^<]+)<\/string>/g));
      if (!matches.length) {
        reject(new Error('Could not determine DMG mount point'));
        return;
      }

      resolve(matches[matches.length - 1][1].trim());
    });

    child.on('error', reject);
  });
}

/**
 * Setup session permissions for screen sharing and media access
 */
function setupSessionPermissions() {
  // Handle permission requests from the renderer
  session.defaultSession.setPermissionRequestHandler(function (webContents, permission, callback, details) {
    const allowedPermissions = [
      'media',
      'mediaKeySystem',
      'geolocation',
      'notifications',
      'fullscreen',
      'pointerLock',
      'display-capture',  // Screen sharing
      'window-management',
      'clipboard-sanitized-write'  // "Copy link" buttons (write only, never read)
    ];

    // For media permissions, check the specific type
    if (permission === 'media') {
      const mediaTypes = details.mediaTypes || [];
      logger.log('info', 'Main', 'Media permission requested: ' + mediaTypes.join(', '));

      // Allow audio and video
      if (mediaTypes.includes('audio') || mediaTypes.includes('video')) {
        callback(true);
        return;
      }
    }

    // Allow display-capture for screen sharing
    if (permission === 'display-capture') {
      logger.log('info', 'Main', 'Display capture permission requested');
      callback(true);
      return;
    }

    if (allowedPermissions.includes(permission)) {
      logger.log('info', 'Main', 'Permission granted: ' + permission);
      callback(true);
    } else {
      logger.log('warn', 'Main', 'Permission denied: ' + permission);
      callback(false);
    }
  });

  // Handle permission check requests
  session.defaultSession.setPermissionCheckHandler(function (webContents, permission, requestingOrigin, details) {
    // Allow all permission checks from our app
    if (requestingOrigin.startsWith(APP_ORIGIN) || requestingOrigin.startsWith('file://')) {
      return true;
    }

    // Allow media and display-capture
    if (permission === 'media' || permission === 'display-capture') {
      return true;
    }

    return false;
  });

  // Handle desktop capturer permission for screen sharing
  // Uses IPC to get sources from renderer (desktopCapturer removed from main in Electron 29+)
  session.defaultSession.setDisplayMediaRequestHandler(async function (request, callback) {
    logger.log('info', 'Main', 'Display media request from: ' + request.frame.url);

    try {
      // Get all available sources via renderer IPC
      const sources = await getDesktopSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 }
      });

      if (sources.length === 0) {
        logger.log('warn', 'Main', 'No display sources available');
        callback({});
        return;
      }

      // On Windows, we need special handling because getDisplayMedia doesn't work properly
      if (process.platform === 'win32') {
        // Get all screens first
        const screens = sources.filter(function (s) { return s.id.startsWith('screen:'); });
        const displays = screen.getAllDisplays();

        if (screens.length > 1) {
          // Multiple displays - show picker dialog
          logger.log('info', 'Main', 'Multiple displays detected: ' + screens.length);

          // Build options for dialog
          const displayOptions = screens.map(function (s, index) {
            const displayInfo = displays[index];
            const label = displayInfo ?
              (displayInfo.id === screen.getPrimaryDisplay().id ? 'Primary Display' : 'Display ' + (index + 1)) +
              ' (' + displayInfo.bounds.width + 'x' + displayInfo.bounds.height + ')' :
              s.name;
            return label;
          });

          // Show display picker dialog
          const result = await dialog.showMessageBox(mainWindow, {
            type: 'question',
            title: 'Select Display to Share',
            message: 'Which display would you like to share?',
            buttons: [...displayOptions, 'Cancel'],
            defaultId: 0,
            cancelId: displayOptions.length
          });

          if (result.response < screens.length) {
            const selectedSource = screens[result.response];
            logger.log('info', 'Main', 'Selected screen: ' + selectedSource.name);
            callback({ video: selectedSource, audio: 'loopback' });
          } else {
            logger.log('info', 'Main', 'Screen share cancelled by user');
            callback({});
          }
          return;
        } else if (screens.length === 1) {
          // Single display - use it directly
          logger.log('info', 'Main', 'Single display, using: ' + screens[0].name);
          callback({ video: screens[0], audio: 'loopback' });
          return;
        }
      }

      // For macOS or fallback: Return the first screen source
      // macOS will show its own system picker
      const screenSources = sources.filter(function (s) { return s.id.startsWith('screen:'); });
      if (screenSources.length > 0) {
        callback({ video: screenSources[0], audio: 'loopback' });
      } else {
        callback({ video: sources[0], audio: 'loopback' });
      }
    } catch (error) {
      logger.log('error', 'Main', 'Failed to get display sources: ' + error.message);
      callback({});
    }
  });

  // PERFORMANCE: Override cache headers for app pages to enable stale-while-revalidate.
  // Next.js sends no-cache on dashboard pages, which forces a full network round-trip
  // before showing anything. By adding stale-while-revalidate, Chromium shows the
  // cached page instantly while revalidating in the background.
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: [APP_URL_PATTERN] },
    function (details, callback) {
      var headers = details.responseHeaders;
      if (!headers) { callback({ responseHeaders: headers }); return; }

      // Only modify main frame (HTML page) responses, not subresources or API calls
      if (details.resourceType === 'mainFrame') {
        var url = details.url || '';
        // Don't touch API responses
        if (!url.includes('/api/')) {
          // Always revalidate the HTML shell so cached old documents never reference deleted chunks.
          headers['Cache-Control'] = ['private, no-cache, no-store, must-revalidate'];
          headers['Pragma'] = ['no-cache'];
          headers['Expires'] = ['0'];
        }
      }

      callback({ responseHeaders: headers });
    }
  );

  logger.log('info', 'Main', 'Session permissions configured');
}

/**
 * Schedule a reload with debouncing to prevent multiple rapid reloads
 */
let pendingReloadTimeout = null;
let lastReloadAttempt = 0;
const MIN_RELOAD_INTERVAL = 30000; // Minimum 30 seconds between reload attempts

function scheduleReload(delayMs) {
  if (isNavigating || isLoadingApp) {
    logger.log('info', 'Main', 'scheduleReload skipped — navigation in progress');
    return;
  }
  if (isDownloadingUpdate) {
    logger.log('info', 'Main', 'scheduleReload skipped — update download in progress');
    return;
  }

  const now = Date.now();

  // Debounce - don't reload too frequently
  if (now - lastReloadAttempt < MIN_RELOAD_INTERVAL) {
    logger.log('info', 'Main', 'Skipping reload - too soon since last attempt');
    return;
  }

  // Clear any pending reload
  if (pendingReloadTimeout) {
    clearTimeout(pendingReloadTimeout);
  }

  pendingReloadTimeout = setTimeout(function () {
    if (!mainWindow || mainWindow.isDestroyed()) return;

    lastReloadAttempt = Date.now();
    logger.log('info', 'Main', 'Executing scheduled soft reload');
    // Use webContents.reload() to leverage cached resources instead of full navigation
    try {
      mainWindow.webContents.reload();
    } catch (e) {
      logger.log('warn', 'Main', 'Soft reload failed, falling back to loadApp: ' + e.message);
      loadRetries = 0;
      loadApp();
    }
  }, delayMs || 1000);
}

function clearLaunchWhitescreenChecks() {
  while (launchWhitescreenTimeouts.length > 0) {
    clearTimeout(launchWhitescreenTimeouts.pop());
  }
}

function scheduleLaunchWhitescreenChecks() {
  clearLaunchWhitescreenChecks();

  LAUNCH_WHITESCREEN_CHECK_DELAYS_MS.forEach(function (delayMs) {
    var timer = setTimeout(async function () {
      if (!mainWindow || mainWindow.isDestroyed() || isDownloadingUpdate) return;

      var currentUrl = '';
      try {
        currentUrl = mainWindow.webContents.getURL();
      } catch (e) {
        return;
      }

      if (!currentUrl.startsWith(APP_URL)) return;

      const isBlank = await checkForWhitescreen();
      if (isBlank) {
        logger.log('warn', 'Main', 'Launch whitescreen detected after ' + delayMs + 'ms');
        recoverFromWhitescreen('launch-check-' + delayMs).catch(function (error) {
          logger.log('error', 'Main', 'Launch whitescreen recovery failed: ' + error.message);
        });
      }
    }, delayMs);

    launchWhitescreenTimeouts.push(timer);
  });
}

async function recoverFromWhitescreen(reason) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (isDownloadingUpdate) return;

  var now = Date.now();
  if (now - lastWhitescreenRecoveryAt < MIN_WHITESCREEN_RECOVERY_INTERVAL) {
    logger.log('info', 'Main', 'Skipping whitescreen recovery — last attempt was too recent');
    return;
  }

  lastWhitescreenRecoveryAt = now;
  clearLaunchWhitescreenChecks();
  clearTimeout(loadTimeout);
  clearTimeout(navigationSafetyTimer);
  clearTimeout(pendingReloadTimeout);
  isLoadingApp = false;
  isNavigating = false;

  var currentUrl = '';
  try {
    currentUrl = mainWindow.webContents.getURL();
  } catch (error) {
    // Use the application root below.
  }
  var recoveryUrl = resolveAppNavigationUrl(APP_ORIGIN, APP_URL, currentUrl);

  logger.log('warn', 'Main', 'Recovering from whitescreen at ' + recoveryUrl + ': ' + reason);

  showLoader();

  try {
    await session.defaultSession.clearCache();
  } catch (error) {
    logger.log('warn', 'Main', 'clearCache during whitescreen recovery failed: ' + error.message);
  }

  try {
    await session.defaultSession.clearStorageData({
      storages: ['cachestorage', 'serviceworkers']
    });
  } catch (error) {
    logger.log('warn', 'Main', 'clearStorageData during whitescreen recovery failed: ' + error.message);
  }

  loadRetries = 0;
  setTimeout(function () {
    loadApp({ forceFresh: true, url: recoveryUrl });
  }, 300);
}

/**
 * Check if the page is showing a whitescreen (blank page)
 */
async function checkForWhitescreen() {
  if (!mainWindow || mainWindow.isDestroyed()) return false;

  try {
    const result = await mainWindow.webContents.executeJavaScript(
      '(' + inspectRendererHealth.toString() + ')()'
    );

    return result.isBlank;
  } catch (e) {
    // If we can't execute JS, page might be broken
    logger.log('warn', 'Main', 'Could not check for whitescreen: ' + e.message);
    return false;
  }
}

/**
 * Clear HTTP cache and service workers if the app version changed.
 * Prevents stale bundles and old data from causing crashes after updates.
 */
async function checkAndClearCacheOnUpdate() {
  try {
    var lastVersion = store.get('lastRunVersion', null);
    var currentVersion = app.getVersion();

    if (lastVersion && lastVersion !== currentVersion) {
      logger.log('info', 'Main', 'Version changed (' + lastVersion + ' \u2192 ' + currentVersion + ') \u2014 clearing cache');
      try {
        await session.defaultSession.clearCache();
      } catch (e) {
        logger.log('warn', 'Main', 'clearCache failed: ' + e.message);
      }
      try {
        await session.defaultSession.clearStorageData({
          storages: ['cachestorage', 'serviceworkers']
        });
      } catch (e) {
        logger.log('warn', 'Main', 'clearStorageData failed: ' + e.message);
      }
      logger.log('info', 'Main', 'Cache cleared after update');
    }

    store.set('lastRunVersion', currentVersion);
  } catch (e) {
    logger.log('warn', 'Main', 'checkAndClearCacheOnUpdate error: ' + e.message);
  }
}

/**
 * Setup network connectivity monitoring
 * Automatically reloads the app when internet connection is restored
 * Also handles system sleep/wake events
 */
let isOnOfflinePage = false;
let networkCheckInterval = null;
let whitescreenCheckInterval = null;
let systemWasAsleep = false;

function setupNetworkMonitoring() {
  // Clear any existing intervals to prevent accumulation
  if (networkCheckInterval) { clearInterval(networkCheckInterval); networkCheckInterval = null; }
  if (whitescreenCheckInterval) { clearInterval(whitescreenCheckInterval); whitescreenCheckInterval = null; }

  // Check network connectivity
  const checkNetworkAndReload = async function () {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (isNavigating || isLoadingApp) return; // Another navigation is already handling things

    var currentUrl = '';
    try { currentUrl = mainWindow.webContents.getURL(); } catch (e) { return; }
    isOnOfflinePage = currentUrl.includes('offline.html') || currentUrl.startsWith('file://');

    if (isOnOfflinePage) {
      try {
        // Try to reach the app server
        const https = require('https');
        const checkPromise = new Promise(function (resolve) {
          const req = https.request({
            hostname: 'app.talio.in',
            port: 443,
            path: '/api/health',
            method: 'HEAD',
            timeout: 5000
          }, function (res) {
            resolve(res.statusCode < 500);
          });
          req.on('error', function () { resolve(false); });
          req.on('timeout', function () { req.destroy(); resolve(false); });
          req.end();
        });

        const isOnline = await checkPromise;

        // Re-check guards after awaiting — state may have changed
        if (isOnline && isOnOfflinePage && !isNavigating && !isLoadingApp && !isDownloadingUpdate) {
          logger.log('info', 'Main', 'Network restored, reloading app...');
          loadRetries = 0;
          loadApp();
        }
      } catch (e) {
        // Network still down
      }
    }
  };

  // Check for whitescreen and recover
  const checkAndRecoverWhitescreen = async function () {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (isDownloadingUpdate) return; // Don't interfere with update screen

    const currentUrl = mainWindow.webContents.getURL();

    // Only check on app pages, not offline/loader pages
    if (!currentUrl.startsWith(APP_URL)) return;

    const isBlank = await checkForWhitescreen();

    if (isBlank) {
      logger.log('warn', 'Main', 'Whitescreen detected, attempting recovery...');
      recoverFromWhitescreen('periodic-check').catch(function (error) {
        logger.log('error', 'Main', 'Periodic whitescreen recovery failed: ' + error.message);
      });
    }
  };

  // Start periodic network check (every 30 seconds — event-driven online/offline handles fast transitions)
  networkCheckInterval = setInterval(checkNetworkAndReload, 30000);

  // Start periodic whitescreen check (every 60 seconds — only checks app pages)
  whitescreenCheckInterval = setInterval(checkAndRecoverWhitescreen, 60000);

  if (!powerMonitorListenersRegistered) {
    powerMonitorListenersRegistered = true;
    powerMonitor.on('shutdown', handleSystemShutdown);

    // Handle system suspend (sleep)
    powerMonitor.on('suspend', function () {
      screenshotService.stopAssetSharing();
      logger.log('info', 'Main', 'System going to sleep');
      systemWasAsleep = true;
      desktopSession.pause('suspend').catch(() => {});
    });

    // Handle system resume (wake)
    powerMonitor.on('resume', function () {
      logger.log('info', 'Main', 'System waking up from sleep');

      if (systemWasAsleep) {
        systemWasAsleep = false;
        desktopSession.resume();

        // Wait a bit for network to reconnect
        setTimeout(function () {
          if (!mainWindow || mainWindow.isDestroyed()) return;

          // Restart screenshot service if it died during sleep (only if clocked in)
          if (isAuthenticated && userData && userData.role !== 'admin') {
            if (!screenshotService.isCapturing && screenshotService.getClockedIn()) {
              logger.log('debug', 'Main', 'Restarting screenshot capture after system resume');
              screenshotService.start();
            }
          }

          var currentUrl = '';
          try { currentUrl = mainWindow.webContents.getURL(); } catch (e) { return; }

          // Only reload if on offline page — don't disrupt live app page
          if (currentUrl.includes('offline.html') || currentUrl.startsWith('file://')) {
            logger.log('info', 'Main', 'On offline page after wake, checking network...');
            checkNetworkAndReload();
          }
        }, 3000);
      }
    });

    // Handle lock screen (user locked their screen)
    powerMonitor.on('lock-screen', function () {
      screenshotService.stopAssetSharing();
      logger.log('debug', 'Main', 'Screen locked');
    });

    // Handle unlock screen
    powerMonitor.on('unlock-screen', function () {
      logger.log('debug', 'Main', 'Screen unlocked');

      // Only restart screenshot service — don't reload the app
      setTimeout(function () {
        if (!mainWindow || mainWindow.isDestroyed()) return;

        if (isAuthenticated && userData && userData.role !== 'admin') {
          if (!screenshotService.isCapturing && screenshotService.getClockedIn()) {
            logger.log('debug', 'Main', 'Restarting screenshot capture after unlock');
            screenshotService.start();
          }
        }
      }, 2000);
    });
  }

  // Handle window focus — only check network if on offline page
  if (mainWindow) {
    mainWindow.on('focus', function () {
      var currentUrl = '';
      try { currentUrl = mainWindow.webContents.getURL(); } catch (e) { return; }

      if (currentUrl.includes('offline.html') || currentUrl.startsWith('file://')) {
        logger.log('info', 'Main', 'Window focused while on offline page, checking network...');
        setTimeout(checkNetworkAndReload, 1000);
      }
    });
  }

  logger.log('debug', 'Main', 'Network and power monitoring setup complete');
}

// App lifecycle events
app.whenReady().then(async function () {
  if (!gotTheLock) return;
  store.set('desktopSessionId', desktopSessionId);
  logger.log('info', 'Main', 'App ready - version ' + app.getVersion());

  // ── Crash-loop detection ──────────────────────────────────────────
  // Track rapid restarts: if the app started 5+ times in the last 60 seconds,
  // skip auto-update and min-version enforcement so the user isn't stuck.
  var startHistory = store.get('startHistory', []);
  var now = Date.now();
  // Keep only starts within the last 60 seconds
  startHistory = startHistory.filter(function (t) { return now - t < 60000; });
  startHistory.push(now);
  store.set('startHistory', startHistory);

  var isCrashLoop = startHistory.length >= 5;
  recoveryPaused = isCrashLoop;
  if (isCrashLoop) {
    logger.log('error', 'Main', 'CRASH LOOP DETECTED - ' + startHistory.length + ' starts in 60s. Entering safe mode: skipping auto-update and min-version enforcement.');
  }

  // Setup session permissions for screen sharing
  setupSessionPermissions();

  // Arm recovery before starting the window and its renderer.
  launchGuardian();
  createWindow();
  createTray();
  initAutoLaunch();

  // Setup network connectivity monitoring
  setupNetworkMonitoring();

  // OS dialogs may stay open until the user responds. Keep startup usable;
  // capture and desktop control independently enforce permissions before use.
  requestPermissions().catch(function () {
    logger.log('warn', 'Permissions', 'Startup permission setup did not finish; access can be requested again when needed.');
  });

  // Setup periodic update version checker
  setupAutoUpdater();

  // Clear old cache/data if the app version changed (prevents stale files after updates)
  await checkAndClearCacheOnUpdate();

  if (!isCrashLoop) {
    // Clean up any legacy updateInstallAttempt data from previous versions
    store.delete('updateInstallAttempt');

    // Check for forced updates (min version)
    var isForced = await checkForceUpdate();
    if (!isForced) {
      // All checks passed — now load the app
      loadApp();
      // Check for updates after app loads
      setTimeout(function () { checkForUpdates(); }, 10000);
    }
  } else {
    // Safe mode — just load the app
    loadApp();
    // In crash-loop safe mode: notify user
    setTimeout(function () {
      if (mainWindow && !mainWindow.isDestroyed()) {
        dialog.showMessageBox(mainWindow, {
          type: 'warning',
          title: 'Safe Mode',
          message: 'Talio started in safe mode',
          detail: 'The app detected multiple rapid restarts. Update checks have been temporarily disabled. If the problem persists, please reinstall the app or contact support.',
          buttons: ['OK']
        }).catch(function () { });
      }
    }, 3000);
  }

  // Restore saved auth only when the stored JWT has not expired.
  restoreSavedAuthentication();

  app.on('activate', function () {
    revealMainWindow();
  });
});

app.on('window-all-closed', function () {
  if (isMaintenanceShutdownActive() || isQuitting) {
    logger.log('info', 'Main', 'All windows closed during shutdown');
    return;
  }

  scheduleWindowRecreation();
});

function handleSystemShutdown() {
  isQuitting = true;
  stopGuardian();
  desktopSession.pause('maintenance').catch(() => {});
}

async function askForceQuit({ count, checkoutOn }) {
  if (isQuitting || !isAuthenticated) return false;
  const action = process.platform === 'win32' ? 'End task' : process.platform === 'darwin' ? 'Force Quit' : 'Force Stop';
  const { response } = await dialog.showMessageBox({
    type: 'question', title: 'Talio reopened', message: 'Did you use ' + action + ' to close Talio?',
    detail: 'Confirmed force quits this shift: ' + count + '. ' +
      (checkoutOn === 1
        ? 'You were recently active on mobile. Confirming now clocks you out if this is your only active desktop.'
        : count + 1 >= checkoutOn
        ? 'Confirming now clocks you out if this is your only active desktop.'
        : 'The fourth confirmation clocks you out if this is your only active desktop.') +
      '\n\nChoose No if Talio crashed or you are unsure. Only force quits confirmed within two minutes count. Talio will email you, copy HR and your reporting leads, and notify admins.',
    buttons: ['No / not sure', 'Yes, I used ' + action], defaultId: 0, cancelId: 0,
  });
  return response === 1 && !isQuitting;
}

function showForceQuitResult(result) {
  if (result?.checkedOut) {
    screenshotService.setClockedIn(false);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('attendance-update', { type: 'check-out', reason: 'desktop_force_quit' });
    }
    showNotification('Clocked out automatically', 'You confirmed ' + result.forceQuitCount + ' force quits this shift.');
  } else if (result?.forceQuitCount) {
    showNotification('Still clocked in', 'Confirmed force quits this shift: ' + result.forceQuitCount + '.');
  } else {
    showNotification('Confirmation unavailable', 'The request expired or could not be verified. Check your attendance.');
  }
}

async function confirmQuit() {
  const requestedFor = store.get('authToken');
  const { response } = await dialog.showMessageBox({
    type: 'warning', title: 'Quit Talio?', message: 'Leave Talio running during your shift.',
    detail: 'If this is your last active desktop, quitting while clocked in will clock you out. Talio will email you, copy HR and your reporting leads, and notify admins. Closing the window keeps Talio running in the tray.',
    buttons: ['Keep running', 'Quit Talio'], defaultId: 0, cancelId: 0,
  });
  if (response !== 1 || isQuitting || requestedFor !== store.get('authToken')) return;
  try {
    await desktopSession.pause('quit');
  } catch {
    if (isQuitting) return;
    const decision = await dialog.showMessageBox({
      type: 'warning', message: 'Talio could not confirm your attendance.',
      detail: 'Your shift may still be open. If you quit, your desktop may be reported offline. Check your attendance when you reconnect.',
      buttons: ['Keep running', 'Quit anyway'], defaultId: 0, cancelId: 0,
    });
    if (decision.response !== 1) {
      desktopSession.resume();
      return;
    }
  }
  if (!isQuitting) {
    isQuitting = true;
    app.quit();
  }
}

app.on('before-quit', function (event) {
  if (!gotTheLock) return;
  if (!isQuitting && isAuthenticated && !isMaintenanceShutdownActive()) {
    event.preventDefault();
    if (!confirmingQuit) {
      confirmingQuit = true;
      confirmQuit().catch(() => {
        if (!isQuitting) desktopSession.resume();
      }).finally(() => { confirmingQuit = false; });
    }
    return;
  }
  isQuitting = true;
  performShutdownCleanup(shutdownMode || 'quit');
});

// Handle uncaught exceptions - NEVER let the app crash
process.on('uncaughtException', function (error) {
  logger.log('error', 'Main', 'Uncaught exception: ' + error.message + '\n' + error.stack);
  // Don't exit - try to recover
  if (!mainWindow || mainWindow.isDestroyed()) {
    logger.log('warn', 'Main', 'Recovering from uncaught exception - recreating window');
    scheduleWindowRecreation();
  }
});

process.on('unhandledRejection', function (reason) {
  logger.log('error', 'Main', 'Unhandled rejection: ' + reason);
  // Don't crash - just log
});

// Handle child process crashes (GPU, utility, etc.) — prevents app from dying on GPU crash
app.on('child-process-gone', function (event, details) {
  logger.log('error', 'Main', 'Child process gone: type=' + details.type + ', reason=' + details.reason + ', name=' + (details.name || '') + ', exitCode=' + details.exitCode);
  // If the GPU process crashed, the renderer may follow — don't exit
  if (details.type === 'GPU') {
    logger.log('warn', 'Main', 'GPU process crashed — renderer may recover automatically');
  }
  // Never exit the app because of a child process crash
});
