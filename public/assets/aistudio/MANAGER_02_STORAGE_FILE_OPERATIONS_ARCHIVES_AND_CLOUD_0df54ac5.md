# MANAGER — IMPLEMENTATION MASTER FILE 2
# Storage, File Operations, Archives, Cloud Providers & Transfer Engine

**Repository:** `Shubham312600/Manager`  
**Baseline inspected:** `main`, app version `2.1.0`, Android `versionCode 15`  
**Purpose:** Complete original file-manager requirements for local storage, SAF, SD/USB OTG, file operations, archives, cloud integrations and reliable transfers.

## 0. Implementation rules

Inspect the latest source first, then make actual changes. Do not create placeholders, simulated operations, fake progress, false success messages or silent overwrites. Do not claim full SD/USB support when only directory listing exists. A provider catalog entry is not proof of a working integration.

Preserve React/TypeScript + Capacitor + native Android Java + Express. Backend is not deployed; local development must work without hosting.

---

# 1. Unified storage architecture

## 1.1 Required locations

Support a coherent file-operation model for:
1. app-private internal storage;
2. user-accessible shared internal storage;
3. SD card through SAF;
4. USB OTG through SAF/document providers;
5. MediaStore collections;
6. cloud storage;
7. optional root locations only when root is actually granted and supported.

Do not treat SAF document URIs, MediaStore content URIs and cloud object IDs as ordinary filesystem paths.

## 1.2 Capability-aware storage adapter

Create/refine a common adapter contract using existing project conventions. It should support, where available:
- `listChildren`
- `getMetadata`
- `openReadStream`
- `openWriteStream`
- `createDirectory`
- `rename`
- `delete`
- `copy`
- `move`
- `exists`
- `getCapabilities`
- `requestAccess`
- `revokeAccess` where supported
- `getAvailableSpace` where supported

Each adapter must declare capabilities. A provider may not support atomic move, arbitrary metadata, random access, server-side copy or resumable upload. UI actions must depend on capabilities, not assumptions.

Use stable identifiers for local, SAF, MediaStore and cloud items. Cloud identifiers must retain provider/account context. Display names are not unique IDs.

---

# 2. Complete SD card and USB OTG operations

**Audit finding:** The inspected native SAF bridge had tree selection, persisted permission handling, directory listing, folder creation, rename and delete. Full read/write/copy/move/stream support was not established by the inspected bridge surface. Recheck current code first.

### Implement

1. Read through `ContentResolver` / `openInputStream`.
2. Write through `openOutputStream` or suitable descriptor APIs.
3. Stream large files with bounded buffers.
4. Copy between SAF and internal storage.
5. Copy between SAF locations where supported.
6. Move using provider-native move when supported; otherwise safe copy-verify-delete.
7. Rename with capability checks.
8. Delete only after confirmation.
9. Create folders.
10. Paginate/bound directory listings.
11. Read metadata through `DocumentsContract` and `OpenableColumns`.
12. Report unsupported provider operations clearly.
13. Persist SAF URI permission flags.
14. Handle revoked permissions and disconnected media.
15. Show SD/USB volume identity and state.
16. Refresh roots after insertion/removal.

### Safe copy/move algorithm

1. Validate source and destination.
2. Check destination capability and available space where possible.
3. Create a temporary destination.
4. Stream with progress and cancellation.
5. Verify byte count and optionally checksum.
6. Finalize destination.
7. Only then delete source for a move.
8. If deletion fails, report copy succeeded/source remains.
9. Never claim atomic move where provider cannot guarantee it.

### UI

- storage locations screen;
- add SD/USB location;
- granted/revoked state;
- reconnect/re-authorize action;
- location capabilities;
- transfer progress;
- clear errors for removed device/revoked grant.

### Tests

Grant/persist/restart/revoke SAF; USB disconnect during read/write; SD removal during copy; large streaming; cross-provider copy; interrupted move preserves source; unsupported operation returns correct error.

---

# 3. Permission refresh and storage-root recovery

Re-check cached storage-directory behavior. Implement:
- app-resume permission refresh;
- refresh after Android Settings;
- cache invalidation on grant/revoke;
- re-resolution of selected storage;
- SAF grant persistence;
- revoked-grant recovery;
- volume insertion/removal handling;
- no automatic data migration or destructive directory switching.

Never present app-private Data as shared storage. Test grant-after-denial, revoke, restart, removal and reinsertion.

---

# 4. Advanced File Operation Center

This is a major new shared subsystem used by all file tools.

## 4.1 Operations

Support:
- copy;
- move;
- rename batches;
- delete batches;
- archive creation/extraction;
- local upload/download;
- cloud transfer;
- folder synchronization;
- backup/restore.

## 4.2 States

Use explicit persisted states:
- queued;
- preparing;
- running;
- paused;
- waiting for network;
- waiting for permission;
- verifying;
- completed;
- completed with warnings;
- failed;
- cancelled;
- needs user action.

Persist recovery metadata, never secret credentials.

## 4.3 Features

- multiple queued operations;
- pause/resume only where supported;
- safe cancellation;
- retry failed jobs/items;
- current file and overall progress;
- transferred bytes and measured speed;
- ETA only when meaningful;
- conflict actions: skip, replace, keep both, compare, ask;
- available-space checks;
- non-sensitive operation logs;
- queue restoration after process restart;
- duplicate-job prevention;
- prevent conflicting jobs from corrupting the same destination;
- WorkManager for durable background work;
- foreground notification when Android requires it;
- metered-network/battery constraints;
- clear cancellation outcome.

## 4.4 Verification and recovery

- verify destination size;
- optional checksum for high-integrity transfers;
- never delete source before move finalization;
- clean abandoned temporary files;
- detect partial destinations after interruption;
- ask before replacing;
- never show 100% before finalization succeeds.

---

# 5. Folder synchronization and backup

## 5.1 Comparison

Detect:
- source-only;
- destination-only;
- same size/timestamp;
- changed size;
- changed timestamp;
- checksum mismatch;
- conflict;
- inaccessible item.

Timestamp equality is not proof of identical contents.

## 5.2 Modes

- preview-only;
- one-way source-to-destination;
- one-way destination-to-source;
- two-way with conflict resolution;
- selected-item sync.

Destructive two-way sync must not be the default.

## 5.3 Conflict handling

Keep source, keep destination, keep both, compare, skip or cancel.

## 5.4 Backup rules

Allow user-configured source folders, destination, schedule, network constraints, filters, retention and last successful run.

Use WorkManager for durable scheduled jobs. Show actual scheduling state; do not claim a job ran if Android deferred/cancelled it.

---

# 6. Archive support

**Original requirement:** ZIP, 7Z, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, GZIP, BZIP2, XZ and RAR extraction where legally and technically supported.

**Reviewed baseline:** ZIP, TAR, TAR.GZ and GZIP were documented as supported. 7Z, RAR, BZIP2 and XZ were listed as missing/blocked. Recheck source/tests before changing status.

## 6.1 Implement 7Z first

- select a maintained compatible library;
- check license compatibility;
- list contents;
- extract;
- create archives only if supported reliably;
- stream large entries;
- progress/cancel;
- password archives only if library support is secure/tested;
- identify unsupported methods;
- add real fixtures and tests.

## 6.2 Other formats

Evaluate BZIP2, XZ and RAR extraction where permitted. Do not claim RAR creation if only extraction works. Do not claim repair unless a real repair algorithm exists and is tested.

## 6.3 Archive security

Preserve/extend:
- Zip Slip/path traversal prevention;
- canonical destination confinement;
- archive-bomb limits;
- max entries;
- max expanded bytes and per-entry size;
- compression-ratio safeguards;
- symlink rejection/handling;
- absolute path and drive-prefix rejection;
- duplicate/conflicting entry handling;
- malformed archive handling;
- streaming;
- cancellation cleanup;
- overwrite confirmation.

Add malicious archive fixtures and corrupted-input tests.

---

# 7. Cloud provider implementation

## 7.1 Capability-aware provider contract

Where supported, providers should implement:
- authenticate;
- refresh credentials;
- list;
- metadata;
- read/download;
- create folder;
- upload;
- rename;
- delete;
- copy;
- move;
- search;
- quota;
- change detection/sync;
- resumable transfer;
- revoke/disconnect.

Declare unsupported operations. Never return success for unsupported actions.

## 7.2 Google Drive

Verify end-to-end:
- OAuth and redirect;
- refresh token handling;
- secure persistence;
- My Drive;
- Shared with me;
- Starred;
- Recent;
- upload/download;
- create folder;
- rename/delete;
- shared-drive behavior where supported;
- quota;
- conflict handling;
- reconnect after restart.

Do not call a UI route a working integration.

## 7.3 WebDAV

Verify:
- HTTPS by default;
- explicit HTTP opt-in;
- Keystore credential storage;
- safe URL validation;
- PROPFIND/listing;
- GET/PUT;
- MKCOL;
- MOVE/COPY where supported;
- DELETE;
- large streaming;
- timeout/retry;
- server-specific capabilities.

## 7.4 SFTP — next provider priority

Use a maintained secure library/integration.

Implement:
- host/port;
- username/key auth as supported;
- host-key verification;
- known-host management;
- no silent acceptance of changed host keys;
- encrypted credential/key storage;
- listing/download/upload/rename/delete/mkdir;
- resume only if genuinely supported;
- host-key mismatch warning;
- secret-free logs.

## 7.5 Future providers

After Google Drive, WebDAV and SFTP genuinely work, evaluate:
1. OneDrive;
2. Dropbox;
3. S3-compatible storage;
4. SMB;
5. FTPS;
6. FTP as explicitly insecure opt-in.

For each: document scopes/protocol, secure credentials, implement actual operations, integration tests and unsupported capabilities. No mock responses in production.

## 7.6 Cross-provider operations

Support local-to-cloud, cloud-to-local and cloud-to-cloud copy where possible. Use server-side copy only when provider supports it; otherwise stream through device. Add queue integration, resumability where supported, conflict handling, retry and integrity verification. Do not route large transfers through Express unnecessarily.

---

# 8. Manual ordering and cloud bookmarks

The database has provider/account-scoped manual-order concepts. Verify end-to-end:
- local folder manual order;
- supported cloud folder manual order;
- persistence after restart/reconnect;
- provider/account/folder scoping;
- no cross-account leakage;
- graceful fallback where provider cannot store custom metadata.

Distinguish local bookmarks from provider stars. Explain whether each bookmark syncs.

---

# 9. Download manager

Add unified active, queued, completed and failed downloads; retry; pause/resume where supported; destination selection; integrity check; duplicate handling; notifications; cancellation; background behavior.

Use WorkManager for durable work when appropriate. Do not run an invisible long-lived background service.

---

# 10. Storage intelligence integration

Use unified adapters where possible for Storage Analyzer and Duplicate Finder.

Enhance:
- folder size;
- largest files;
- empty folders;
- duplicate detection;
- category breakdown;
- file age analysis;
- cleanup preview;
- removable-storage analysis.

Scan only granted locations. Never delete automatically. Cleanup must be previewed and confirmed.

---

# 11. Implementation phases

**A — Storage foundations:** audit adapters; SAF read/write/stream/copy/move; permission refresh; capability model; removable-media lifecycle.

**B — File operation engine:** persistent queue; safe copy/move/delete; progress/cancel/retry; WorkManager; conflicts and verification.

**C — Archives:** 7Z; BZIP2/XZ where feasible; RAR evaluation; security fixtures.

**D — Cloud reliability:** Keystore credentials; Google Drive verification; WebDAV verification; SFTP.

**E — Additional providers:** OneDrive, Dropbox, S3, SMB, FTPS/optional FTP.

**F — Sync and backup:** folder comparison; one-way sync; safe two-way sync; scheduled rules; restore tests.

---

# 12. Required tests

For every adapter/operation test normal operation, zero-byte/large files, unsupported capability, denied/revoked permission, removed storage, existing destination, insufficient space, interruption, process death, network loss, timeout, expired authentication, corrupted transfer, cancellation, duplicate jobs and traversal attempts.

Run TypeScript, unit/integration tests, Android native tests, Android build and real device tests with SD/USB hardware when available. Do not claim removable-storage support based only on emulator or browser tests.

---

# 13. Definition of done

- SD/USB can perform all supported real operations.
- SAF permissions recover after restart/revocation.
- Operations are streamed and recoverable.
- Move never deletes source before destination finalization.
- Queue survives process death where designed.
- 7Z is genuinely implemented and tested.
- Google Drive and WebDAV have verified end-to-end operations.
- SFTP is implemented or has a specific blocker.
- Future providers are not misrepresented.
- Manual ordering/bookmarks persist correctly.
- No fake progress or cloud records.
- Limitations are visible and documented.

## Final report

Exact files changed; adapters completed; provider capability matrix; archive formats truly supported; tests run; Android/device verification; known blockers.
