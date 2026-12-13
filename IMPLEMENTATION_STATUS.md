# Implementation Status — ZManager v1.5.0 (`versionCode 12`)

**Runtime Environment:** Node.js v22 + React 19 + Vite + Express + SQLite (`node:sqlite`) local full-stack web & Capacitor Android application runtime. The backend is **not deployed** (runs locally via `npm run dev` on `http://localhost:3000`); no Android SDK, JDK, Gradle, or `.git` repository is present in this container.

---

## Implemented & Tested Features (v1.5.0)

- **Redesigned Cloud Storage & Account Experience (`src/components/CloudStorageView.tsx`, `src/components/cloud/*`, `src/lib/cloudDashboardLogic.ts`)**:
  - Material blue/cyan/turquoise hero header with mobile drawer toggle, Manager branding, Cloud File Search, Cloud Settings, and Light/Dark toggle, plus an overlapping gradient Account Profile Card connected to live Firebase Auth (Google + Email/Password, verification status, refresh, sign-out — zero hardcoded accounts).
  - Live Cloud Storage Usage circular ring & segmented breakdown aggregating real Google Drive (`storageQuota`) and WebDAV RFC 4331 `PROPFIND` quotas with honest empty/unsupported/error states.
  - Connected Providers 4-card grid + `Manage All` modal (Google Drive live connect/browse, WebDAV Add/Edit/Test/Browse/Disconnect, honest `Requires Setup` catalog for OneDrive/Dropbox/S3/SFTP/SMB/FTPS/FTP).
  - 2×2 Quick Actions (**Upload Files** with live XHR progress/speed/cancel/retry, **Sync Now** with real local↔WebDAV SHA-256 sync + Firestore sync + Android WorkManager panel, **Transfer Files** multi-file copy/move between local/WebDAV/Google Drive, **Backup & Restore** SHA-256 ZIP snapshots with explicit overwrite confirmation).
  - Recent Activity vertical dotted timeline (real Firestore + backend ops + sync history only), persistent Cloud Bookmarks, Multi-Provider Cloud Search, Cloud Settings persisted in SQLite `user_preferences.cloudSettings`, active operations progress tray, and Cloud Security Info modal.
  - Backend routes `GET /api/cloud/quota`, `PATCH /api/cloud/accounts/:id`, `POST /api/cloud/accounts/:id/test`, `GET /api/cloud/search`, and `POST /api/cloud/transfer` protected by `requireAuth`, `requireAdmin`, SSRF validation, rate limits, and `AbortSignal` cancellation.
- **Zero-Config Local Development & Honest Connectivity**:
  - Frontend + authenticated Express backend run together via `npm run dev` on `http://localhost:3000` with zero required `.env` variables; Vite standalone proxy (`/api` → `http://127.0.0.1:3000`) configured for separate dev runs.
  - Web runtime never silently falls back to mock `localStorage` data when the local backend is stopped; displays a clear **Local Backend Server Not Running** screen with a **Retry Connection** action.
  - `src/lib/standaloneStorage.ts` is preserved exclusively for native Android Capacitor offline storage.
- **Obsolete `cloud_sandbox` Removal**:
  - Completely removed `DEV_CLOUD_ROOT`, `dev_cloud` directory creation, `cloud_sandbox` union types, and obsolete UI filters while preserving server-side rejection of any raw `cloud_sandbox` request in both development and production.
- **Zero Production Dependency Advisories (`npm audit --omit=dev` = 0)**:
  - Replaced vulnerable `xlsx` with `exceljs@4.4.0` (`src/lib/spreadsheetWorkbook.ts`, `OfficeDocumentEditors.tsx`, `AppBuilderView.tsx`) supporting multi-sheet `.xlsx` + RFC-4180 `.csv`/`.tsv`, formula preservation, memory/sheet/row/col bounds, and malformed/legacy-format rejection.
  - Upgraded `tar` to `8.1.8` with `strict: true` parsing and npm `overrides` pinning patched `tar`, `unzipper@^0.12.5`, `glob@^14.0.9`, and `uuid@^11.1.1`.
- **Backend Security, Authentication & Rate Limiting**:
  - HMAC-SHA256 signed session tokens (`zm1.<payload>.<sig>`), constant-time `ADMIN_PASSCODE`, Firebase RS256 ID token verification, session logout revocation, mandatory `requireAuth` on all `/api/*` endpoints (except `/api/health` and `/api/auth/*`), `requireAdmin` on privileged mutations, and sliding-window per-IP rate limiters (`429` + `Retry-After`).
  - Streaming disk-backed uploads (`multer.diskStorage`) with per-file/total/count caps, `fs.statfs` storage quota enforcement, sanitized filenames, and guaranteed temp file cleanup.
  - Sanitized API error responses (`redactSensitiveForLogs`), production gating of `simulateStep6Failure`, and HTTP security headers.
- **Hardened Streaming Archive Engine**:
  - Create, browse, test integrity, extract all, and extract selected entries for **ZIP**, **TAR**, **TAR.GZ**, and **GZIP (`.gz`)** with strict TAR header checking, mid-stream decompression bomb guard, `AbortSignal` cancellation, ZIP Slip & symlink rejection, and isolated staging rollback leaving zero partial files.
- **Core File Manager, Dual-Pane Explorer, Viewers, Editors & Backup**:
  - Real local filesystem CRUD, persistent Manual Order / Auto Sort / Custom Groups in SQLite, multi-select clipboard, global search, SHA-256 duplicate finder, Storage Analyzer, Recent Files with **Clear Recent History**, Recycle Bin restore/empty, Built-in Text/Code/Image/Audio/Video/PDF/Office editors, SSRF-safe full WebDAV CRUD, Firebase Auth (Email/Password + Google Sign-In), Google Drive v3 browse/upload/search, versioned ZIP Backup/Restore (excluding credentials), and Root Mode Risk Acknowledgment dialog.

---

## Implemented, Not Device-Tested (Android Native Layer)

> Code is implemented, integrated with the Capacitor WebView bridge and React UI, and covered by JVM/Node unit & static contract tests, but has **not** been compiled with Gradle or executed on a physical Android device/emulator in this container.

- **AndroidX WorkManager Background Sync**: `BackgroundSyncWorker.java`, `SyncWorkScheduler.java`, `MainActivity.java` origin-locked bridge, `src/lib/capacitorNative.ts`, `src/lib/androidNativeHelpers.ts`, and `CloudQuickActionModals.tsx` Sync modal scheduling/status/cancel UI (`androidx.work:work-runtime:2.9.1`).
- **Android Scoped Storage MediaStore Indexing**: `MediaStoreIndexer.java`, `READ_MEDIA_VISUAL_USER_SELECTED` in `AndroidManifest.xml`, runtime `RequestMultiplePermissions` launcher in `MainActivity.java`, `src/lib/capacitorNative.ts`, and paginated category integration in `FileBrowserPane.tsx` (coexisting alongside SAF).
- **Android SAF, PackageManager App Associations, FileProvider & Hardened Bridge**: `MainActivity.java`, `file_paths.xml`, `network_security_config.xml`, and `OpenWithModal.tsx` native app discovery/launch.

---

## Blocked / Pending External Environment

- **Android Gradle APK Compilation & On-Device QA**: Blocked in this container due to missing JDK, Gradle, and Android SDK (`ANDROID_HOME`). Ready for CI build via `.github/workflows/android-apk-release.yml` or local Android Studio.
- **Git Commit & Release Tag**: `.git` is not initialized in this container; version bump (`1.5.0` / `versionCode 12`) is synchronized across source files ready for Git commit/tag.
- **7Z / RAR / BZIP2 / XZ Codecs**: Blocked by absence of native codec binaries/decoders; honestly reported via `/api/archives/capabilities`.
- **OneDrive / Dropbox / S3 / SFTP / SMB / FTPS / FTP Live Protocol Clients**: Blocked by external OAuth client registrations and native protocol drivers; honestly displayed as `Requires Setup` in the Cloud Storage provider catalog without simulation.
