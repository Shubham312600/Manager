# Missing & Incomplete Features Analysis

> Updated for **v1.3.0 (`versionCode 9`)** against `MASTER_SPECIFICATION_Android_File_Manager_Complete.md`.

---

## 1. Completed in v1.3.0 (Previously Missing / Broken / Partial)

All high-priority audit targets for `v1.3.0` have been implemented and verified:

1. **Backend Authentication, RBAC & Rate Limiting** (`server/lib/authMiddleware.ts`, `server.ts`, `src/lib/api.ts`) — **DONE**
2. **Streaming Disk-Backed Uploads & Storage Quota Checks** (`server.ts`) — **DONE**
3. **SSRF-Safe Full WebDAV Client (`PROPFIND`/`GET`/`PUT`/`MKCOL`/`MOVE`/`DELETE`) & UI** (`server/lib/security.ts`, `server/lib/cloudAndBackupService.ts`, `src/components/CloudStorageView.tsx`) — **DONE**
4. **Streaming Decompression Bomb Protection, Atomic Staging, Cancellation & Native GZIP (`.gz`)** (`server/lib/archiveService.ts`, `src/components/ArchiveTools.tsx`) — **DONE**
5. **Hardened Native Android JS Bridge, Scoped FileProvider, Network Security Config, SAF & Real `PackageManager` App Associations** (`MainActivity.java`, `file_paths.xml`, `AndroidManifest.xml`, `network_security_config.xml`, `capacitorNative.ts`, `appAssociationEngine.ts`, `OpenWithModal.tsx`, `AdvancedToolsViews.tsx`, `SettingsView.tsx`, `App.tsx`) — **DONE** *(Android on-device QA pending JDK/Android SDK)*
6. **Recent Files Clear Action, Root Risk Confirmation Modal, Removable Storage Browsing & Version Bump (`1.3.0` / `versionCode 9`)** — **DONE**
7. **Hardened Production Android Release CI Workflow & Reproducible `package-lock.json`** (`.github/workflows/android-apk-release.yml`, `android/app/build.gradle`) — **DONE**

---

## 2. Remaining Unimplemented or Environment-Blocked Features

| Feature | Status | Reason / Blocker | Current Honest Handling |
|---|---|---|---|
| **7Z / RAR / BZIP2 / XZ Archive Codecs** | BLOCKED BY ENVIRONMENT | Container and APK runtime lack `7z`, `unrar`, `bzip2`, and `xz` native CLI binaries or pure-JS/WASM decoders. | Explicitly reported as unsupported in `GET /api/archives/capabilities` and `ArchiveTools.tsx` (never simulated). |
| **OneDrive / Dropbox / Amazon S3 / SFTP / SMB / FTPS / FTP Live Protocol Clients** | BLOCKED BY EXTERNAL CREDENTIALS / DRIVERS | Requires external OAuth client IDs (Azure AD, Dropbox) and native protocol drivers (`@aws-sdk/client-s3`, `ssh2`, SMB2/3). | Honestly labeled in Cloud Storage Provider Status matrix; `cloud_sandbox` blocked in production. |
| **Google Drive Direct File Tree Browsing** | BLOCKED BY EXTERNAL CREDENTIALS | Requires user-configured Google Workspace OAuth Drive scopes. | Firebase Email/Password + Google Sign-In works; Drive file browser remains explicitly labeled pending OAuth Drive scope authorization. |
| **Android Background WorkManager Sync & Native MediaStore Indexing** | NOT IMPLEMENTED | Requires native Kotlin/Java background service classes compiled and tested with Android SDK. | Foreground sync, duplicate scan, and storage analysis operate reliably in the Capacitor WebView + backend/standalone engines. |
| **Local Android APK Build & Physical Device Testing** | BLOCKED BY ENVIRONMENT | No JDK (`java`/`javac`), `gradle`, or Android SDK (`ANDROID_HOME`) installed in this workspace container. | Statically validated via `apkReleaseConfig.test.ts`; ready to compile via GitHub Actions `.github/workflows/android-apk-release.yml` or local Android Studio. |
| **Replace Unmaintained `xlsx` Dependency & Upgrade `tar`** | RECOMMENDED FOLLOW-UP | `npm audit --omit=dev` flags `tar <=8.0.1` (fixable) and `xlsx *` (no upstream npm fix). | Mitigated at runtime by server-side TAR pre-validation and avoiding untrusted server-side `.xlsx` parsing; recommended to swap `xlsx` for `exceljs` and upgrade `tar`. |
