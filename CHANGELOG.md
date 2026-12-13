# Changelog

All notable changes to **ZManager (Nexus File Manager)** are documented in this file.

## [1.4.0] — 2026-12-13 (Android `versionCode 11`)

### Security & Dependency Hardening (Zero Production Advisories)
- **Replaced Vulnerable `xlsx` with `exceljs` (`src/lib/spreadsheetWorkbook.ts`, `src/components/OfficeDocumentEditors.tsx`, `src/components/AppBuilderView.tsx`)**: Completely removed `xlsx` from `package.json` and `package-lock.json`; implemented `exceljs@4.4.0`-backed multi-sheet `.xlsx` + RFC-4180 `.csv`/`.tsv` parsing and exporting with formula preservation, worksheet-name sanitization, ZIP magic validation, memory/row/column bounds, and clear rejection of malformed or unsupported legacy binary formats.
- **Upgraded `tar` to `8.1.8` & Enabled Strict TAR Parsing (`server/lib/archiveService.ts`, `package.json`)**: Upgraded `tar` to `8.1.8` with npm `overrides` pinning patched transitive `tar`, `unzipper` (`^0.12.5`), `glob` (`^14.0.9`), and `uuid` (`^11.1.1`), bringing `npm audit --omit=dev` to **0 vulnerabilities**; enabled `strict: true` on `tar.t` and `tar.x` and added comprehensive TAR/TAR.GZ security & rollback regression tests.
- **Removed Obsolete `cloud_sandbox` / `DEV_CLOUD_ROOT` Code (`server/lib/storageService.ts`, `src/types/fileManager.ts`, `src/lib/firestoreSyncService.ts`, `src/lib/api.ts`, `server/lib/cloudAndBackupService.ts`, `src/components/CloudStorageView.tsx`)**: Eliminated unused `DEV_CLOUD_ROOT` exports, `dev_cloud` folder initialization, `cloud_sandbox` provider union types, and obsolete sandbox filters while preserving explicit runtime rejection of raw `cloud_sandbox` payloads and preserving `src/lib/standaloneStorage.ts` for native Android offline device storage.

### Native Android Features (Implemented, Not Device-Tested in Workspace Container)
- **AndroidX WorkManager Background Sync (`BackgroundSyncWorker.java`, `SyncWorkScheduler.java`, `MainActivity.java`, `src/lib/capacitorNative.ts`, `src/components/CloudStorageView.tsx`)**: Added `androidx.work:work-runtime:2.9.1` and `work-testing`, unique work naming (duplicate job prevention), Wi-Fi/battery/charging constraints, exponential retry backoff, cancellation, progress reporting, SAF/storage permission-revocation failure safety, SSRF endpoint validation, and honest failure reporting when cloud providers are unavailable.
- **Android Scoped Storage MediaStore Indexing (`MediaStoreIndexer.java`, `AndroidManifest.xml`, `MainActivity.java`, `src/lib/capacitorNative.ts`, `src/lib/androidNativeHelpers.ts`, `src/components/FileBrowserPane.tsx`)**: Added real `ContentResolver` indexing for Images, Videos, Audio, Documents, and Downloads coexisting alongside SAF, API-level runtime permission handling (`READ_EXTERNAL_STORAGE` on API ≤32, `READ_MEDIA_*` on API 33, `READ_MEDIA_VISUAL_USER_SELECTED` partial access on API 34+, `MANAGE_EXTERNAL_STORAGE`), parameterized queries, pagination (`QUERY_ARG_LIMIT`/`OFFSET`), URI deduplication, and stale-entry filtering.

### Testing & Documentation
- Added `src/lib/spreadsheetWorkbook.test.ts`, `src/lib/androidNativeFeatures.test.ts`, `android/app/src/test/java/com/nexus/filemanager/WorkManagerAndMediaStoreTest.java`, TAR/TAR.GZ security/rollback tests, and WebDAV CRUD tests (**98 / 98** automated tests passing).
- Synchronized all project documentation to `v1.4.0` (`versionCode 11`).

## [1.3.1] — 2026-12-12 (Android `versionCode 10`)

### Local Development Configuration & Honesty Improvements
- **Zero-Config Local Development (`src/lib/runtimeConfig.ts`, `vite.config.ts`, `server.ts`)**: Separated development and production runtime/CORS configuration cleanly so local development runs frontend + authenticated backend together via `npm run dev` on `http://localhost:3000` with zero required `.env` variables or hosted backend URLs, plus an automatic `/api` Vite dev proxy if Vite is ever launched standalone.
- **No Silent Mock File Fallbacks (`src/lib/api.ts`, `src/components/BackendConnectionError.tsx`, `src/App.tsx`, `src/components/CloudStorageView.tsx`)**: Removed silent web fallback to browser `localStorage` mock storage when the local backend is stopped; the app now surfaces a clear **Local Backend Server Not Running** error card/banner with `npm run dev` guidance and a **Retry Connection** button while keeping all backend authentication and security checks strictly enabled.
- **Removed Fake Cloud Sandbox (`server/lib/cloudAndBackupService.ts`)**: Disabled `cloud_sandbox` accounts across both development and production environments so only real WebDAV and Google Drive/Firebase connections are permitted.
- **Beginner-Friendly Setup Docs (`.env.example`, `README.md`)**: Split `.env.example` into Local Development (no configuration needed) vs. optional future Production Deployment settings, and added a beginner-friendly step-by-step local setup guide in `README.md`.

## [1.3.0] — 2026-12-12 (Android `versionCode 9`)

### Security Hardening
- **Backend API Authentication & RBAC (`server/lib/authMiddleware.ts`, `server.ts`)**: Protected all `/api/*` file, archive, cloud, sync, backup, and settings routes with HMAC-SHA256 signed session tokens (`POST /api/auth/session`, `POST /api/auth/logout`, Firebase ID token verification, and `ADMIN_PASSCODE` constant-time verification). Enforced `requireAdmin` on privileged endpoints (`permissions`, `owner`, `cloud/accounts`, `sync/pairs`, `backups`, `preferences`, `excluded-folders`, `app-associations/reset-all`). Added sliding-window rate limiting with `Retry-After` headers and redacted error/log responses.
- **Streaming Disk Uploads**: Replaced `multer.memoryStorage()` with streaming `multer.diskStorage()` enforcing per-file (`UPLOAD_MAX_FILE_BYTES`), total batch (`UPLOAD_MAX_TOTAL_BYTES`), file count (`UPLOAD_MAX_FILES`), and workspace quota (`STORAGE_QUOTA_BYTES`) limits with guaranteed temporary-file cleanup.
- **SSRF & DNS Rebinding Protection (`server/lib/security.ts`, `server/lib/cloudAndBackupService.ts`)**: Added async DNS resolution checks (`validateAndResolveOutboundUrl`) and manual-redirect-validated `safeOutboundFetch` blocking loopback, unspecified, cloud metadata (`169.254.169.254`, `fd00:ec2::254`), link-local, multicast, IPv4-mapped IPv6 bypasses, and private LAN ranges by default (with explicit per-account `allowLocalNetwork` opt-in for NAS WebDAV servers while never allowing loopback or cloud metadata). Blocked `cloud_sandbox` in production (`NODE_ENV=production`).
- **Streaming Archive Bomb & ZIP Slip Defense (`server/lib/archiveService.ts`)**: Rewrote ZIP extraction and integrity verification to stream entries through a real-time decompression guard (`createDecompressionGuardStream`) enforcing max archive bytes, entry count, per-entry size, total expanded bytes, compression ratio, nesting depth, symlink rejection, ZIP Slip prevention, cancellation via `AbortSignal`, and atomic staging cleanup on abort or error.
- **Android Native Bridge & FileProvider Hardening (`MainActivity.java`, `file_paths.xml`, `AndroidManifest.xml`, `network_security_config.xml`)**:
  - Removed `<root-path name="root" path="." />` from `file_paths.xml` in favor of narrowly scoped shared cache/files and named media directories.
  - Set `android:allowBackup="false"`, removed `usesCleartextTraffic="true"` and `requestLegacyExternalStorage`, and enforced HTTPS via `network_security_config.xml`.
  - Restricted every `@JavascriptInterface` method to trusted WebView origins (`isTrustedWebViewOrigin()`), disabled dangerous WebView file/content/universal access flags and third-party cookies, and replaced arbitrary path traversal with canonical approved-root enforcement.
- **Release Pipeline Hardening (`.github/workflows/android-apk-release.yml`, `android/app/build.gradle`)**: Separated PR/branch debug builds from tag/manual signed production releases, removed ephemeral release keystore generation (fail-fast when signing secrets are missing), added version tag consistency checks, and added `apksigner verify` verification.

### Features & Fixes
- **Native Android App Associations**: Added `PackageManager.queryIntentActivities` discovery (`queryCompatibleApps`), live availability checks (`isAppAvailable`), explicit component launching (`openFileWithSpecificApp`), cloud-file staging for external Android apps (`stageBase64ForExternalOpen`), and uninstalled-app stale-handler fallback in `OpenWithModal` and `App.tsx`.
- **Android Storage Access Framework (SAF)**: Added `ACTION_OPEN_DOCUMENT_TREE` permission launcher, persistable URI permission tracking (`getPersistedSafTrees`, `releaseSafTree`), and SAF directory/CRUD bridge methods; fixed SD Card and USB OTG views to mount `FileBrowserPane` when removable volumes are available and expose SAF folder granting on Android when unavailable.
- **Full WebDAV CRUD & Cloud Provider Matrix**: Wired complete WebDAV browse, download, upload, folder creation, rename/move, and delete into backend routes and `CloudStorageView` alongside an honest cloud provider capability list.
- **Native GZIP (`.gz`) Archive Support & Cancellation**: Added streaming `.gz` creation, listing, integrity verification, and extraction, plus `GET /api/archives/capabilities` and `POST /api/operations/:id/cancel`.
- **Recent History Clear & Root Risk Confirmation**: Added `POST /api/recent/clear` with UI button in `RecentFilesView`, non-prompting native root detection (`checkRootAvailability`), and explicit risk acknowledgment dialog before enabling optional root mode in `SettingsView`.

## [1.2.3] — Earlier Release (Android `versionCode 8`)
- Baseline web/Capacitor release with dual-pane MT file browser, built-in editors/viewers, Firebase Auth/Google Drive integration, SQLite persistence, and GitHub Actions APK workflow.
