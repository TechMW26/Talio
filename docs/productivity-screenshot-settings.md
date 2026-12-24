# Productivity screenshot policy

Admins can use Settings → Productivity to enable or disable screenshot uploads
for their tenant. The default is enabled for compatibility. Admin and HR screens
remain excluded regardless of the switch. Attendance is independent of this policy.

The policy is one deterministic `servicesettings/productivity` application record
inside the existing tenant database namespace. Reads are point lookups; updates
recheck the administrator's active role inside the same transaction as the write.
The regular clocked-in workflow needs no additional device configuration.

The upload endpoint checks policy before parsing multipart media and returns an
acknowledged `dropped` response when disabled so older clients do not retry forever.
Existing media is not deleted and already queued analysis may complete. Updated
desktop source checks policy before screen capture and fails closed on network
errors; installing that client-side guard requires a desktop rebuild/release.
The server gate works immediately with existing desktop versions.

## Optional sharing while clocked out

**Allow screenshots while clocked out** is off by default. In Settings →
Productivity an administrator can enable it alongside Screenshot capture and
save both switches. Disabling the master switch also clears this option.

1. In the same organisation's Assets inventory, assign a Laptop to the employee.
   Configure the organisation's office hours and working days.
2. On that managed laptop only, make `TALIO_COMPANY_ASSET_CODE` available to the
   updated Talio Desktop process at launch. Use the assigned asset code (printable
   ASCII, up to 100 characters). Do not put device codes in Vercel or in a shared
   installer. This is an inventory label, not hardware attestation.
3. At signed-in startup without an active shift or after clock-out, eligible
   employees can accept or decline a one-hour session. To retry or start another
   session, use **Share screenshots while clocked out…** in the Talio tray.
   Older desktop builds do not offer sharing. No mobile or web capture is added.

The same four-minute schedule and private storage apply. The desktop checks
eligibility before prompting and before each capture. The API rechecks tenant,
role, assignment and office hours on upload and marks these records as
`captureType: asset` with `metadata.assetId` and `metadata.outsideAttendance`.
Off-clock images are never queued for offline replay. Stop, closing the indicator,
lock, sleep, logout, going offline or expiry ends sharing. Clock-in restores
ordinary capture. Sharing never clocks anyone in or out. Stopping cannot recall
an upload already received by the server.

## Read and index costs

Tenant-local image metadata now reuses the initial lookup, eliminating one
Firestore metadata read per `getImageInfo` call without cross-request caches or
weakening historical shared-image ownership checks.

`firestore.indexes.json` exempts only `records.overflow`, `records.version`, and
`parts.bytes` from automatic indexing. These envelope fields are read by document
ID, never business query filters. All `data.*` indexes remain unchanged. This
reduces unused index storage and write fanout, not the base document-write price.

Deploy exemptions with `node scripts/firestore-migration/deploy-field-exemptions.cjs
--apply` using the approved principal with `datastore.indexes.get` and
`datastore.indexes.update`. Without `--apply`, the script only inspects. It fails
before mutation when permissions are missing. Vercel deploys do not apply these
Firestore administrative changes. No live data is rewritten or deleted.
