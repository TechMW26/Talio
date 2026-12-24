# Face clock

Opt-in attendance on a paired browser, not a dashboard session. This feature starts disabled. Only enable it after reviewing the organisation’s biometric policy, access, retention and alternate attendance process. Existing attendance is still available without enrollment.

## Setup and trial

- Use an active organisation with GPS attendance and attendance machines enabled. Configure the existing integration encryption key securely and keep it stable. Backups containing encrypted templates must follow the organisation's retention policy.
- In **Settings → Face Clock**, an admin can enable the clock, copy the organisation URL (/clock/<slug>) and issue a code. Open the URL in a dedicated signed-out browser profile on a trusted device. Never leave the admin signed in on a shared kiosk.
- Each code is single-use, valid for five minutes, and supersedes the last code. Each pairing grants a 30-day HttpOnly cookie scoped to attendance. To remove a lost device use **Disable and unpair all**, then pair the remaining devices afresh. Do not distribute pairing codes publicly.
- In their own signed-in app employees opt in and enroll only their own face. Supervise enrollment and confirm the identity on the account. Extra sampling is separately optional. Use **Remove my face profile** to delete the templates, then enroll again to change consent. Existing attendance records are retained.
- On HTTPS grant camera and location access. Start the camera once, choose Clock in or Clock out, and stand alone in the guide. Follow the slight turn cue. Only the confirmation means the server saved the punch. Step away before the next scan. The receipt briefly shows the matched company, shift, local timestamps and device GPS. It names a site only when verified. Each scan uses the employee’s current company hours and permitted sites, including organisation-wide locations and employee/department restrictions. Assign employees explicitly in multi-company organisations. Edit hours under Organisation and sites under Work locations.
- Before rollout test both directions on real devices, low light, glasses, similar faces, multiple people, dropped network, GPS denial, expired pairing, revoked consent and schedule boundaries. Confirm attendance history and notifications on test accounts only. Measure false accepts and rejections locally. A head turn is not proof of liveness; do not use as the sole control in an unsupervised, adversarial environment or base disciplinary decisions on a failed scan.

## Data and models

A server-timed, single-use scan binds the selected direction and first frame digest. The server re-detects and compares three temporary frames in memory within the paired organisation. Images and recognition scores are not returned or persisted. The employee profile holds three encrypted enrollment vectors and, if consented, at most three extra samples (one per 24 hours from successful high-confidence punches only). Enrollment templates always anchor identity. Deleting or deactivating the employee via the employee account flow removes their profile. Disabling the kiosk alone does not delete profiles.

The ONNX Runtime browser files are copied from the pinned npm dependency on install. Models and corresponding licenses are included from [OpenCV Zoo](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models):

- face_detection_yunet_2023mar.onnx (MIT), SHA-256 8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4
- face_recognition_sface_2021dec.onnx (Apache-2.0), SHA-256 0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79

Run the focused tests with `npm test -- --runInBand tests/api/face-clock.test.js tests/api/middleware-verified-headers.test.js`. These tests simulate model output; they do not establish field accuracy.
