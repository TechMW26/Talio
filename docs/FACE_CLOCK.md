# Face clock

Face Clock starts disabled. Enabling it requires face setup for all active linked employee accounts across roles. Before enabling it, review biometric policy, camera availability, retention, administrator recovery and alternative attendance arrangements. The kiosk runs in a paired browser, not a dashboard session.

## Setup and trial

**Tablet:** open https://app.talio.in/clock or install the standalone Talio Clock APK.
In Settings → Face Clock, enable the clock and check **Show organisation name and slug in public tablet search** to make it discoverable. Only listed organisations are shown. Uncheck to remove the listing without revoking devices. Choose the organisation on the tablet and enter a fresh one-time code. The app remembers only its slug and verifies the HttpOnly cookie on launch. Revocation or expiry requires pairing again. Camera and precise location are requested only on the paired screen.

Build the Android test APK from the repository root with JDK 17, Android SDK 36 and Gradle 8.11.1: `gradle -p android/clock assembleDebug`. The debug variant uses the Android debug signer with debugging disabled; it is for sideload testing, not store distribution.

- Use an active organisation with GPS attendance and attendance machines enabled. Configure the existing integration encryption key securely and keep it stable. Backups containing encrypted templates must follow the organisation's retention policy.
- In **Settings → Face Clock**, an admin can enable the clock, copy the organisation URL (/clock/<slug>) and issue a code. Open the URL in a dedicated signed-out browser profile on a trusted device. Never leave the admin signed in on a shared kiosk.
- Each code is single-use, valid for five minutes, and supersedes the last code. Each pairing grants a 30-day HttpOnly cookie scoped to attendance. To remove a lost device use **Disable and unpair all**, then pair the remaining devices afresh. Do not distribute pairing codes publicly.
- In their own signed-in dashboard employees review the notice and agree before scanning. Supervise enrollment and confirm account identity. The Users page derives Complete/Incomplete from the current linked profile; no backfill is needed. Setup waits for server confirmation, including when completed from another device. Unlinked, inactive or conflicting account mappings require administrator attention, not enrollment on someone else's record. Removing a profile restarts setup when enabled. It does not delete attendance. Additional sampling is off during required setup.
- Grant camera and location access on the HTTPS kiosk. The visible paired page automatically starts scanning. Stand alone for three seconds and follow the turn cue. On the employee’s local attendance day, the first successful scan clocks in and a later scan clocks out. Step away between scans. Scans starting within one minute of clock-in or after clock-out do not write a new punch. Check the receipt before leaving, and verify attendance in the app if the connection drops. Site, schedule, timezone and geofence rules follow the employee’s company. Assign employees explicitly in multi-company organisations.
- Before rollout test both directions on real devices, low light, glasses, similar faces, multiple people, dropped network, GPS denial, expired pairing, revoked consent and schedule boundaries. Confirm attendance history and notifications on test accounts only. Measure false accepts and rejections locally. A head turn is not proof of liveness; do not use as the sole control in an unsupervised, adversarial environment or base disciplinary decisions on a failed scan.

## Data and models

A server-timed, single-use scan binds the selected direction and first frame digest. The server re-detects and compares three temporary frames in memory within the paired organisation. Images and recognition scores are not returned or persisted. The employee profile holds three encrypted enrollment vectors and, if consented, at most three extra samples (one per 24 hours from successful high-confidence punches only). Enrollment templates always anchor identity. Deleting or deactivating the employee via the employee account flow removes their profile. Disabling the kiosk alone does not delete profiles.

The ONNX Runtime browser files are copied from the pinned npm dependency on install. Models and corresponding licenses are included from [OpenCV Zoo](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models):

- face_detection_yunet_2023mar.onnx (MIT), SHA-256 8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4
- face_recognition_sface_2021dec.onnx (Apache-2.0), SHA-256 0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79

Run the focused tests with `npm test -- --runInBand tests/api/face-clock.test.js tests/api/middleware-verified-headers.test.js`. These tests simulate model output; they do not establish field accuracy.
