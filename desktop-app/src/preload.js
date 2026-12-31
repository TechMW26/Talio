/**
 * Preload Script v6.0.24
 * Exposes secure IPC channels to the renderer process
 * With enhanced screen sharing support for Windows multi-display
 */

const { contextBridge, ipcRenderer } = require('electron');

// Expose protected methods to the renderer
contextBridge.exposeInMainWorld('electronAPI', {
  nativePip: true,
  nativePipGeometry: true,
  resizeMiraCamera: layout => ipcRenderer.send('mira-camera-layout', layout),
  captureMiraAppSnapshot: () => ipcRenderer.invoke('mira-app-snapshot'),
  captureMiraDesktopScreen: () => ipcRenderer.invoke('mira-desktop-screen'),
  activateMira: function() {
    return ipcRenderer.invoke('mira-wake');
  },
  // App info
  ...(process.platform === 'win32' ? {
    bundledWatchdog: true,
    getWindowsRecovery: () => ipcRenderer.invoke('windows-recovery-status'),
    requestWindowsRecovery: () => ipcRenderer.invoke('windows-recovery-request'),
    onWindowsRecovery: callback => {
      const listener = () => callback();
      ipcRenderer.on('windows-recovery-changed', listener);
      return () => ipcRenderer.removeListener('windows-recovery-changed', listener);
    },
  } : {}),
  getAppVersion: function() {
    return ipcRenderer.invoke('get-app-version');
  },
  
  // Authentication
  onAuthSuccess: function(callback) {
    ipcRenderer.on('auth-success', function(event, data) {
      callback(data);
    });
  },
  
  sendAuthData: function(data) {
    return ipcRenderer.invoke('auth-data', data);
  },
  
  logout: function() {
    return ipcRenderer.invoke('logout');
  },
  
  // Screenshot service
  startCapture: function() {
    return ipcRenderer.invoke('start-capture');
  },
  
  stopCapture: function() {
    return ipcRenderer.invoke('stop-capture');
  },
  
  manualCapture: function() {
    return ipcRenderer.invoke('manual-capture');
  },
  
  getCaptureStatus: function() {
    return ipcRenderer.invoke('get-capture-status');
  },
  
  getCaptureStats: function() {
    return ipcRenderer.invoke('get-capture-stats');
  },

  refreshDesktopSession: () => ipcRenderer.invoke('refresh-desktop-session'),

  attendanceClockIn: function() {
    return ipcRenderer.invoke('attendance-clock-in');
  },

  attendanceClockOut: function() {
    return ipcRenderer.invoke('attendance-clock-out');
  },

  getClockInStatus: function() {
    return ipcRenderer.invoke('get-clock-in-status');
  },
  
  // Desktop capture for screen sharing (used by meetings)
  // Routes through main process IPC since desktopCapturer is main-process-only in Electron 35+
  getDesktopSources: async function(options) {
    try {
      return await ipcRenderer.invoke('get-desktop-sources', options);
    } catch (error) {
      console.error('[Preload] Error getting desktop sources:', error);
      return [];
    }
  },
  
  // Get desktop sources with JPEG buffer data for screenshot service
  // Routes through main process IPC since desktopCapturer is main-process-only in Electron 35+
  getDesktopSourcesForCapture: async function(options) {
    try {
      return await ipcRenderer.invoke('get-desktop-sources-for-capture', options);
    } catch (error) {
      console.error('[Preload] Error getting desktop sources for capture:', error);
      return [];
    }
  },
  
  // Get all connected displays for multi-monitor selection
  getDisplays: function() {
    return ipcRenderer.invoke('get-displays');
  },
  
  // Request screen sharing with source picker (for Windows)
  requestScreenShare: function() {
    return ipcRenderer.invoke('request-screen-share');
  },
  
  // Get screen share stream directly via IPC
  getScreenShareStream: async function(sourceId) {
    return ipcRenderer.invoke('get-screen-share-stream', sourceId);
  },
  
  // Session management
  getSessionInfo: function() {
    return ipcRenderer.invoke('get-session-info');
  },
  
  // Network status
  setOnlineStatus: function(online) {
    return ipcRenderer.invoke('set-online-status', online);
  },
  
  // Window controls
  minimizeWindow: function() {
    return ipcRenderer.invoke('minimize-window');
  },
  
  maximizeWindow: function() {
    return ipcRenderer.invoke('maximize-window');
  },
  
  closeWindow: function() {
    return ipcRenderer.invoke('close-window');
  },
  
  // Notifications
  showNotification: function(title, body) {
    return ipcRenderer.invoke('show-notification', { title: title, body: body });
  },

  // Notification permission management
  checkNotificationPermission: function() {
    return ipcRenderer.invoke('check-notification-permission');
  },

  openNotificationSettings: function() {
    return ipcRenderer.invoke('open-notification-settings');
  },

  testNotification: function() {
    return ipcRenderer.invoke('test-notification');
  },

  // Screen recording & permission management
  computerTask: function(input) {
    return ipcRenderer.invoke('mira-computer', input);
  },
  prepareComputerTask: function(visual = false) {
    return ipcRenderer.invoke('mira-computer', { operation: 'warm', visual: visual === true });
  },
  setMiraRendererActivity: function(input) {
    return ipcRenderer.invoke('mira-renderer-activity', input);
  },
  moveLivePip: function(position) {
    return ipcRenderer.invoke('mira-move-pip', position);
  },
  miraPermissions: function(kind) {
    return ipcRenderer.invoke('mira-permissions', kind);
  },
  checkScreenPermission: function() {
    return ipcRenderer.invoke('check-screen-permission');
  },

  requestScreenPermission: function() {
    return ipcRenderer.invoke('request-screen-permission');
  },

  getAllPermissions: function() {
    return ipcRenderer.invoke('get-all-permissions');
  },

  // Event listeners
  onCaptureStatus: function(callback) {
    ipcRenderer.on('capture-status', function(event, data) {
      callback(data);
    });
  },
  
  onSessionUpdate: function(callback) {
    ipcRenderer.on('session-update', function(event, data) {
      callback(data);
    });
  },
  
  onNotification: function(callback) {
    ipcRenderer.on('notification', function(event, data) {
      callback(data);
    });
  },

  onAttendanceUpdate: function(callback) {
    ipcRenderer.on('attendance-update', function(event, data) {
      callback(data);
    });
  },
  
  onSocketStatus: function(callback) {
    ipcRenderer.on('socket-status', function(event, data) {
      callback(data);
    });
  },
  
  onOnlineStatus: function(callback) {
    ipcRenderer.on('online-status', function(event, data) {
      callback(data);
    });
  },
  
  // Remove listeners
  removeAllListeners: function(channel) {
    ipcRenderer.removeAllListeners(channel);
  },
  
  // Restart app (for crash recovery)
  restartApp: function() {
    return ipcRenderer.invoke('restart-app');
  },
  
  // Welcome screen completion
  welcomeComplete: function() {
    return ipcRenderer.invoke('welcome-complete');
  },

  // Load main app (for offline page retry)
  loadApp: function() {
    return ipcRenderer.invoke('load-app');
  },

  // Check connectivity via main process (avoids CORS issues on file:// pages)
  checkConnectivity: function() {
    return ipcRenderer.invoke('check-connectivity');
  },

  // ── Update ──────────────────────────────────────────────────────
  checkForUpdate: function(options) {
    return ipcRenderer.invoke('check-for-update', options);
  },

  startUpdate: function(version) {
    return ipcRenderer.invoke('start-update', version);
  },

  retryUpdate: function() {
    return ipcRenderer.invoke('retry-update');
  },

  // ── App Info ──────────────────────────────────────────────────────
  getAppInfo: function() {
    return ipcRenderer.invoke('get-app-info');
  },

  onUpdateStatus: function(callback) {
    ipcRenderer.on('update-status', function(event, data) {
      callback(data);
    });
  },

  // ── Title Bar ──────────────────────────────────────────────────────
  setTitleBarColor: function(color) {
    return ipcRenderer.invoke('set-title-bar-color', color);
  },
  
  // Check if running on Windows (for screen share workaround)
  isWindows: function() {
    return process.platform === 'win32';
  },
  
  // Check platform
  getPlatform: function() {
    return process.platform;
  }
});

// Also expose a flag to indicate this is running in Electron
contextBridge.exposeInMainWorld('isElectron', true);
contextBridge.exposeInMainWorld('platform', process.platform);

console.log('[Preload] Talio Desktop API exposed');
