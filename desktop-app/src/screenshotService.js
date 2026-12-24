/**
 * Screenshot Service v6.0.24
 * Handles automatic screen capture with tenant-controlled Vercel Blob uploads
 * Uses main-process desktopCapturer via IPC (Electron 35+ compatibility)
 */

const { screen } = require('electron');
const fetch = require('node-fetch');
const FormData = require('form-data');
const logger = require('./logger');
const offlineQueue = require('./offlineQueue');

// Configuration
const CAPTURE_INTERVAL_MS = 4 * 60 * 1000; // 4 minutes for every eligible employee
const ASSET_SESSION_MS = 60 * 60 * 1000;
const DEFAULT_API_BASE_URL = 'https://app.talio.in';
const API_BASE_URL = (process.env.TALIO_APP_URL || DEFAULT_API_BASE_URL).replace(/\/+$/, '');
const JPEG_QUALITY = 80;

class ScreenshotService {
  constructor() {
    this.isCapturing = false;
    this.captureTimer = null;
    this.userId = null;
    this.employeeId = null;
    this.userRole = null;
    this.token = null;
    this.isOnline = true;
    this.mainWindow = null;
    this.captureCount = 0;
    this.lastCaptureTime = null;
    this.lastScheduledCaptureAt = null;
    this.onPermissionError = null; // Callback for permission errors
    this.permissionErrorShown = false; // Only show once per session
    this.getDesktopSources = null; // IPC function to get desktop sources from renderer
    this.checkPermission = null; // Function to check screen recording permission
    this.consecutiveFailures = 0; // Track consecutive capture failures
    this.lastStartTime = 0; // Debounce start() calls
    this.isClockedIn = false; // Whether user has clocked in to attendance
    this.attendanceRevision = 0;
  }

  initialize(config) {
    // Repeated auth events must not dismiss the indicator or prompt a second time.
    if (this.assetSession && this.userId === config.userId && this.token === config.token &&
        this.userRole === config.role && this.mainWindow === config.mainWindow &&
        this.assetCode === config.assetCode?.trim()) return;
    if (!this.token || this.userId !== config.userId) this.assetOfferMade = false;
    this.stopAssetSharing();
    this.assetCode = config.assetCode?.trim();
    this.showAssetSharing = config.showAssetSharing;
    this.attendanceRevision++;
    this.isClockedIn = false;
    // Stop any existing capture session before re-initializing
    // This fixes the bug where isCapturing stays true after window recreation/crash
    if (this.isCapturing || this.captureTimer) {
      logger.log('info', 'ScreenshotService', 'Stopping existing capture before re-initialization');
      if (this.captureTimer) {
        clearInterval(this.captureTimer);
        this.captureTimer = null;
      }
      this.isCapturing = false;
    }

    if (this.userId !== config.userId) this.lastScheduledCaptureAt = null;
    this.userId = config.userId;
    this.employeeId = config.employeeId;
    this.userRole = config.role;
    this.token = config.token;
    this.mainWindow = config.mainWindow;
    this.getDesktopSources = config.getDesktopSources || null;
    this.checkPermission = config.checkPermission || null;
    this.onPermissionError = config.onPermissionError || null;
    this.permissionErrorShown = false;
    this.consecutiveFailures = 0;

    // Initialize offline queue with upload function
    var self = this;
    offlineQueue.initialize(function (data) {
      return self.uploadScreenshot(data.buffer, data);
    });

    logger.log('info', 'ScreenshotService', 'Initialized for user ' + this.userId + ' (role: ' + this.userRole + ')');
  }

  /**
   * Reset permission error flag so the error dialog can be shown again.
   * Called when screen recording permission is newly granted.
   */
  resetPermissionError() {
    this.permissionErrorShown = false;
    this.consecutiveFailures = 0;
    logger.log('info', 'ScreenshotService', 'Permission error state reset — captures will retry');
  }

  // Show permission error notification (only once per session until reset)
  showPermissionError(message) {
    if (!this.permissionErrorShown && this.onPermissionError) {
      this.onPermissionError(message);
      this.permissionErrorShown = true;
    }
  }

  /**
   * Check if screen recording permission is available before attempting capture.
   * Returns true if capture should proceed, false if permission is missing.
   */
  hasScreenPermission() {
    if (!this.checkPermission) return true; // No checker = assume OK
    var status = this.checkPermission();
    return status === 'granted';
  }

  shouldCapture() {
    // Privileged screens must never be captured.
    if (!this.userRole || ['admin', 'hr'].includes(String(this.userRole).trim().toLowerCase())) {
      logger.log('info', 'ScreenshotService', 'Admin user - capture disabled');
      return false;
    }
    return true;
  }

  async policyAllows(session) {
    try {
      const response = await fetch(API_BASE_URL + '/api/settings/productivity', {
        headers: {
          Authorization: 'Bearer ' + this.token,
          ...(session ? { 'x-talio-asset-code': session.code } : {}),
        },
        signal: AbortSignal.timeout(10000),
      });
      const policy = await response.json();
      return response.ok && policy.success && policy.data?.screenshotsEnabled === true &&
        (!session || (policy.data.allowClockedOutScreenshots === true && policy.data.assetCaptureAllowed === true));
    } catch { return false; }
  }

  async offerAssetSharing(manual = false) {
    if (this.assetOfferMade && !manual) return false;
    if (this.assetSession || this.isClockedIn || !this.isOnline || !this.token ||
        !this.assetCode || !this.showAssetSharing || !this.checkPermission || !this.shouldCapture()) return false;
    const session = { code: this.assetCode, controller: new AbortController() };
    this.assetSession = session;
    const stop = () => this.stopAssetSharing(session);
    try {
      if (!await this.policyAllows(session) || this.assetSession !== session) return false;
      this.assetOfferMade = true;
      session.visible = await this.showAssetSharing({
        parent: this.mainWindow, signal: session.controller.signal, stop,
      });
      if (this.assetSession !== session || !session.visible?.()) return false;
      session.until = Date.now() + ASSET_SESSION_MS;
      session.timer = setTimeout(stop, ASSET_SESSION_MS);
      return this.start();
    } catch { return false; }
    finally {
      if (!session.until || !this.isCapturing) stop();
    }
  }

  sharingActive(session) {
    return !!session && this.assetSession === session && !this.isClockedIn &&
      this.isOnline && Date.now() < session.until && session.visible?.() === true;
  }

  stopAssetSharing(session = this.assetSession) {
    if (!session || this.assetSession !== session) return;
    this.assetSession = null;
    clearTimeout(session.timer);
    session.controller.abort();
    if (!this.isClockedIn) this.stopTimer();
  }

  setClockedIn(status, offer = true) {
    this.attendanceRevision++;
    var wasClockedIn = this.isClockedIn;
    this.isClockedIn = !!status;
    logger.log('info', 'ScreenshotService', 'Clock-in status changed: ' + wasClockedIn + ' -> ' + this.isClockedIn);

    if (this.isClockedIn && !wasClockedIn) {
      this.assetOfferMade = false;
      this.stopAssetSharing();
      // User just clocked in — start capturing
      this.start();
    } else if (!this.isClockedIn && wasClockedIn) {
      // User just clocked out — stop capturing
      this.stop();
      logger.log('info', 'ScreenshotService', 'Capture stopped: user clocked out');
      if (offer) void this.offerAssetSharing();
    }
  }

  getClockedIn() {
    return this.isClockedIn;
  }

  start() {
    if (!this.shouldCapture()) {
      logger.log('info', 'ScreenshotService', 'Capture not allowed for this user');
      return false;
    }

    if (!this.isClockedIn && !this.sharingActive(this.assetSession)) {
      logger.log('info', 'ScreenshotService', 'Not clocked in - capture will not start until clock-in');
      return false;
    }

    // An active timer owns the cadence; repeated startup events must not reset it.
    var now = Date.now();
    if (this.isCapturing && this.captureTimer) {
      logger.log('debug', 'ScreenshotService', 'start() debounced — already capturing (started ' + Math.round((now - this.lastStartTime) / 1000) + 's ago)');
      return true;
    }

    if (this.isCapturing) {
      logger.log('warn', 'ScreenshotService', 'Already capturing — stopping old session and restarting');
      this.stop();
    }

    this.isCapturing = true;
    this.lastStartTime = now;

    // Take first screenshot immediately
    this.captureScreen('session_start');

    // Start interval
    var self = this;
    this.captureTimer = setInterval(function () {
      self.captureScreen('automatic');
    }, CAPTURE_INTERVAL_MS);

    logger.log('info', 'ScreenshotService', 'Started capturing every ' + (CAPTURE_INTERVAL_MS / 1000) + ' seconds');
    return true;
  }

  stop() {
    if (this.assetSession) return this.stopAssetSharing();
    this.stopTimer();
  }

  stopTimer() {
    if (this.captureTimer) {
      clearInterval(this.captureTimer);
      this.captureTimer = null;
    }

    this.isCapturing = false;

    logger.log('info', 'ScreenshotService', 'Stopped capturing. Total: ' + this.captureCount);
  }

  setOnlineStatus(online) {
    this.isOnline = online;
    if (!online) this.stopAssetSharing();
    offlineQueue.setOnlineStatus(online);
    logger.log('info', 'ScreenshotService', 'Online status: ' + online);
  }

  async captureScreen(captureType) {
    if (!this.isCapturing && captureType === 'automatic') {
      return null;
    }

    const session = this.isClockedIn ? null : this.assetSession;
    const token = this.token;
    const scheduled = captureType === 'automatic' || captureType === 'session_start';
    if (!this.isClockedIn && !scheduled) return null;
    const stillAllowed = () => this.token === token && this.shouldCapture() &&
      (session ? this.sharingActive(session) : this.isClockedIn);
    if (!stillAllowed()) {
      if (session?.until) this.stopAssetSharing(session);
      return null;
    }
    if (scheduled && this.lastScheduledCaptureAt !== null && Date.now() - this.lastScheduledCaptureAt < CAPTURE_INTERVAL_MS) return null;

    // Check the organisation policy before asking the OS to capture any pixels.
    // Fail closed on network errors; the regular timer can try again later.
    if (!await this.policyAllows(session) || !stillAllowed()) {
      if (session) this.stopAssetSharing(session);
      return null;
    }

    // Pre-capture permission check (avoids unnecessary IPC calls when permission is missing)
    if (!this.hasScreenPermission()) {
      if (session) this.stopAssetSharing(session);
      logger.log('warn', 'ScreenshotService', 'Screen recording permission not granted — skipping capture');
      this.showPermissionError('Screen Recording permission is required. Please grant permission in System Preferences → Privacy & Security → Screen Recording.');
      return { success: false, error: 'Screen recording permission not granted' };
    }

    try {
      // Reconnects/repeated start calls must not produce extra employee captures.
      if (scheduled) {
        const now = Date.now();
        if (this.lastScheduledCaptureAt !== null && now - this.lastScheduledCaptureAt < CAPTURE_INTERVAL_MS) return null;
        this.lastScheduledCaptureAt = now;
      }
      logger.log('debug', 'ScreenshotService', 'Capturing screen (' + captureType + ')');

      if (!this.getDesktopSources) {
        throw new Error('Desktop sources function not available - window may not be loaded');
      }

      // Get all screens via main process desktopCapturer
      const sources = await this.getDesktopSources({
        types: ['screen'],
        thumbnailSize: this.getOptimalSize()
      });
      if (!stillAllowed()) {
        if (session) this.stopAssetSharing(session);
        return null;
      }

      if (!sources || sources.length === 0) {
        this.consecutiveFailures++;
        logger.log('error', 'ScreenshotService', 'No screen sources available (failure #' + this.consecutiveFailures + ')');
        this.showPermissionError(process.platform === 'darwin'
          ? 'Screen Recording permission may be required. Please check System Preferences → Privacy & Security → Screen Recording.'
          : 'Screen capture is not working. Please check your security software or try running Talio as Administrator.');
        throw new Error('No screen sources available');
      }

      // Get primary display
      const primaryDisplay = screen.getPrimaryDisplay();
      var primarySource = sources.find(function (s) {
        return s.display_id === String(primaryDisplay.id);
      }) || (!session || sources.length === 1 ? sources[0] : null);
      if (!primarySource) throw new Error('Primary display not identifiable');

      // Check if thumbnail is empty (permission denied often results in blank thumbnail)
      if (primarySource.isEmpty) {
        this.consecutiveFailures++;
        logger.log('error', 'ScreenshotService', 'Screenshot is empty (failure #' + this.consecutiveFailures + ')');
        this.showPermissionError(process.platform === 'darwin'
          ? 'Screenshots are blank. Please grant Screen Recording permission in System Preferences → Privacy & Security → Screen Recording.'
          : 'Screenshots are blank. Please check your security software or try running Talio as Administrator.');
        throw new Error('Screenshot is empty - Screen Recording permission not granted');
      }

      // Convert base64 JPEG data back to a Buffer
      const buffer = Buffer.from(primarySource.thumbnailJPEG, 'base64');

      // Additional check for buffer size (very small = likely failed capture)
      if (buffer.length < 1000) {
        this.consecutiveFailures++;
        logger.log('error', 'ScreenshotService', 'Screenshot buffer too small (' + buffer.length + ' bytes, failure #' + this.consecutiveFailures + ')');
        throw new Error('Screenshot capture failed - buffer too small');
      }

      logger.log('debug', 'ScreenshotService', 'Screenshot captured successfully (' + buffer.length + ' bytes)');

      // Reset failure counter on success
      this.consecutiveFailures = 0;
      this.captureCount++;
      this.lastCaptureTime = new Date().toISOString();

      // Upload or queue (no session grouping — server bins by date)
      if (session) {
        const result = await this.uploadScreenshot(buffer, { captureType: 'asset', session });
        if (!result?.success || result.dropped) this.stopAssetSharing(session);
        return result;
      }
      if (this.isOnline) {
        return await this.uploadScreenshot(buffer, {
          captureType: captureType
        });
      } else {
        return offlineQueue.add({
          buffer: buffer,
          userId: this.userId,
          employeeId: this.employeeId,
          captureType: captureType,
          timestamp: this.lastCaptureTime
        });
      }
    } catch (error) {
      if (session) this.stopAssetSharing(session);
      logger.log('error', 'ScreenshotService', 'Capture failed: ' + error.message);
      return { success: false, error: error.message };
    }
  }

  getOptimalSize() {
    const primaryDisplay = screen.getPrimaryDisplay();
    const scaleFactor = primaryDisplay.scaleFactor || 1;

    // Capture at reasonable resolution (cap at 1920x1080 for bandwidth)
    return {
      width: Math.min(1920, primaryDisplay.workAreaSize.width * scaleFactor),
      height: Math.min(1080, primaryDisplay.workAreaSize.height * scaleFactor)
    };
  }

  async uploadScreenshot(buffer, metadata) {
    metadata = metadata || {};

    try {
      const formData = new FormData();
      formData.append('screenshot', buffer, {
        filename: 'screenshot_' + Date.now() + '.jpg',
        contentType: 'image/jpeg'
      });
      formData.append('captureType', metadata.captureType || 'automatic');
      formData.append('timestamp', metadata.timestamp || new Date().toISOString());

      const response = await fetch(API_BASE_URL + '/api/activity/screenshot', {
        method: 'POST',
        ...(metadata.session ? { signal: metadata.session.controller.signal } : {}),
        headers: {
          'Authorization': 'Bearer ' + this.token,
          ...(metadata.session ? { 'x-talio-asset-code': metadata.session.code } : {}),
        },
        body: formData
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error('Upload failed: ' + response.status + ' - ' + errorText);
      }

      const result = await response.json();
      if (result.dropped) return { success: true, dropped: true };

      logger.log('info', 'ScreenshotService', 'Uploaded successfully: ' + (result.imagekitUrl || result.imageUrl || 'OK'));

      return {
        success: true,
        imageUrl: result.imagekitUrl || result.imageUrl,
        imagekitFileId: result.imagekitFileId,
        screenshotId: result.screenshotId || result._id
      };
    } catch (error) {
      logger.log('error', 'ScreenshotService', 'Upload failed: ' + error.message);

      // If network error and we have a buffer, queue it
      if (!metadata.session && !metadata.isRetry && buffer) {
        return offlineQueue.add({
          buffer: buffer,
          userId: this.userId,
          employeeId: this.employeeId,
          captureType: metadata.captureType || 'automatic',
          timestamp: metadata.timestamp || new Date().toISOString()
        });
      }

      return { success: false, error: error.message };
    }
  }

  async manualCapture() {
    // Allow manual captures even if auto-capture is paused
    // But still block admins
    if (this.userRole === 'admin') {
      logger.log('warn', 'ScreenshotService', 'Manual capture blocked for admin');
      return { success: false, error: 'Admin users cannot capture screenshots' };
    }

    return await this.captureScreen('manual');
  }

  getStatus() {
    return {
      isCapturing: this.isCapturing,
      isClockedIn: this.isClockedIn,
      captureCount: this.captureCount,
      lastCaptureTime: this.lastCaptureTime,
      isOnline: this.isOnline,
      queue: offlineQueue.getStatus(),
      userRole: this.userRole,
      captureAllowed: this.shouldCapture()
    };
  }

  getStats() {
    return {
      captureCount: this.captureCount,
      lastCaptureTime: this.lastCaptureTime,
      queue: offlineQueue.getStatus()
    };
  }

  reset() {
    this.stop();
    this.attendanceRevision++;
    this.isClockedIn = false;
    this.token = null;
    this.assetCode = null;
    this.userRole = null;
    this.captureCount = 0;
    this.lastCaptureTime = null;
    offlineQueue.reset();
    logger.log('info', 'ScreenshotService', 'Reset complete');
  }
}

module.exports = new ScreenshotService();
