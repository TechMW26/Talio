# Talio Desktop App

Electron desktop application for Talio HRMS — productivity insights and team collaboration.

## Features

- **Automatic Screen Capture**: Captures screen every 1 minute
- **Activity Sessions**: 30-minute sessions with 30 captures each
- **ImageKit Integration**: All screenshots uploaded to ImageKit CDN
- **Offline Support**: Queue captures when offline, upload when back online
- **Role-Based Restrictions**: Admin screens never captured, department heads can only capture their department
- **Auto-Start**: Starts at user login on packaged installations, subject to OS settings
- **No White Screens**: Proper loader and offline UI

## Desktop session watchdog

Closing the window goes straight to the tray without a quit prompt or checkout.
If the tray is unavailable the window minimizes instead. The tray shows the connection
status, startup and crash recovery preferences, and Quit. The helper monitors the
main process, not employee activity. It attempts one recovery per unexpected exit;
five starts within a minute pause recovery. Explicit quits and updates disarm it.
The helper ships with each installer in `app.asar.unpacked/src/guardian.js`.
The afterPack hook compares the actual packaged file with the reviewed source
before signing. No separate helper download or OS service installation is needed.

The main process calls `/api/attendance/desktop-session` at sign-in, on attendance
events and every minute. Only a signed-in user's open shift is monitored. A
confirmed Quit on the last active desktop checks out that shift using server time
and records the reason `desktop_quit`. An unreachable server cannot confirm a quit.
Neither missing heartbeats nor an unreported process kill alone change attendance.
The session ID distinguishes installations; it is not hardware attestation.

The desktop client saves one server-issued recovery ID while a shift is active.
On an unclean restart it presents that ID once. If the same device, user and
shift still have a live lease, the server rotates the ID and schedules a warning.
The desktop asks whether the employee used Force Quit, End task or Force Stop.
Only an affirmative response within two minutes counts. No, dismissal, expiry,
and offline gaps do not count. The fourth or later confirmation on the only
active desktop checks out the shift with reason `desktop_force_quit`. The
counter resets on a new check-in. A normal, explicitly confirmed tray Quit
remains a separate action. Sleep, sign-out and clean shutdown clear the marker.

A surviving helper can request one restart after a process exit. If the OS
stops the whole process tree, no helper remains to reopen the app. The server
can only detect loss of contact. It cannot infer a person's intent from that.

The authenticated `/api/cron/desktop-watchdog` job runs every minute. After five
minutes without a heartbeat from any desktop (15 minutes after a reported sleep
or update) it records one offline incident. Reconnecting starts a new window.
Each incident schedules an employee warning email and a tenant admin inbox alert.
Warnings copy active HR accounts in the employee's company, direct managers,
team leads and department heads. These addresses are visible to all recipients.
After partial SMTP acceptance only undelivered recipients are retried.
Channels retry separately, up to six attempts. Check `desktopincidents` for failed
delivery. Email is subject to the normal provider's delivery guarantees.

Release the server before rolling out packaged clients. Verify the cron secret,
mail transport and background notification queue in a test tenant. On each OS,
exercise login, tray close/open, crash recovery, sleep/resume, offline/reconnect,
an update and confirmed Quit with a test employee. Verify the employee's timecard,
the warning mailbox and a separate administrator's inbox. Older desktop builds
and browser-only sessions do not register for this watchdog.

## Requirements

- Node.js 18+
- npm 9+

## Development

```bash
# Install dependencies
npm install

# Run in development mode
npm run dev

# Run against production server
npm start
```

## Building

```bash
# Build for all platforms
npm run build

# Build for macOS only
npm run build:mac

# Build for Windows only
npm run build:win

# Build for Linux only
npm run build:linux
```

## Architecture

```
src/
├── main.js              # Electron main process
├── preload.js           # Renderer preload script
├── screenshotService.js # Screen capture logic
├── sessionManager.js    # Activity session tracking
├── offlineQueue.js      # Offline queue management
├── imagekitUploader.js  # ImageKit upload handler
├── socketHandler.js     # Socket.IO for real-time events
├── permissionHandler.js # macOS permission management
└── logger.js            # Debug logging
```

## Capture Rules

| Role | Self-Capture | Capture Others |
|------|--------------|----------------|
| Admin | ❌ Never | ✅ Any user (manual) |
| Department Head | ✅ Automatic | ✅ Own department only |
| Employee | ✅ Automatic | ❌ Not allowed |

## Storage Structure (ImageKit)

```
activity/
├── {userId}/
│   ├── {YYYY-MM-DD}/
│   │   ├── {timestamp}.webp
│   │   └── ...
│   └── ...
└── ...
```

## Environment Variables

- `TALIO_APP_URL` - Override server URL (default: https://app.talio.in)

## Version History

- **4.0.0** - Complete rewrite with ImageKit, sessions, offline queue
- **3.1.0** - Previous version (deprecated)
