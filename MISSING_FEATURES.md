# Missing & Incomplete Features Analysis — ZManager

## Current Final Status — 2026-12-15 (`v2.10.0` / `versionCode 28`, Final Remaining Work Hardening)

> Completed in `v2.10.0`: strict release channel separation (`preview-v*`, `prerelease: true`, `make_latest: false`), real pure-`node:crypto` APK Signature Scheme v2/v3 Merkle + RSA/ECDSA/DSA + X.509 SPKI + v3 rotation + v1 MANIFEST.MF entry digest verification, hardened DEX Adler-32/SHA-1 structural inspector + bounded Dalvik preview, RAR4/RAR5 magic-byte detection, binary MP4/MOV/WebM/MKV/WAV/MP3/FLAC/OGG probing + atomic verified lossless PCM WAV trimming, live FTPS (`basic-ftp@^6.2.6`, TLS 1.2+) + opt-in FTP, unified OneDrive/Dropbox/S3 REST/PKCE/SigV4 clients (verified against local mock servers), strict native Android background-sync allowlist (`cloud_webdav`, `local_index` only), and full 47-case physical-device verification plan (`DEVICE_VERIFICATION_REPORT.md`). Verified via **238/238** Node/TS tests, **40/40** Android JVM tests, `lintDebug` 0 errors, `npm run release:dry-run` 13/13, `npm audit --omit=dev` 0 vulnerabilities, fail-closed `assembleRelease`, and `assembleDebug`.

| Item | Status | Reason / Blocker | Next Action |
| --- | --- | --- | --- |
| **Physical Android Device & Emulator QA (47 Test Cases)** | `device_test_required` (`NOT TESTED`) | No Android emulator or physical device is attached to this container. | Install `app-debug.apk` (SHA-256 `496528c90bc0edb37c572cdbcd48bed6cd3ca579f64fd6e41cf1f5f0ca8bb327`) or CI-signed release APK on Android 11–15 hardware and execute all 47 cases in `DEVICE_VERIFICATION_REPORT.md`. |
| **Production Signing Secrets (`production-android-release`) & Signed Release APK** | `BLOCKED BY EXTERNAL CONFIGURATION` | Production keystore, passwords, alias, and `ANDROID_SIGNING_CERT_SHA256` are not configured in this workspace. | Configure all 5 secrets in the protected `production-android-release` GitHub Environment before creating a stable `vX.Y.Z` tag. |
| **GitHub `main` Branch Protection & `v*` Tag Ruleset** | `MANUAL ACTION REQUIRED` | GitHub repository settings and `.git` metadata are not accessible from this container. | Configure manually in GitHub Settings using the checklist in `README.md`. |
| **OneDrive, Dropbox & S3 Live-Account Integration Verification** | `credentials_required` | Clients are implemented (`server/lib/cloudProvidersService.ts`) and verified against local mock HTTP servers; live provider accounts/OAuth apps are external. | Register client IDs / supply credentials and run live integration checks on device/staging. |
| **Background Sync for OneDrive / Dropbox / S3 / SFTP / FTPS / Google Drive** | `unsupported` (Intentional Safety Guard) | Native `BackgroundSyncWorker.java` currently implements verified worker adapters only for `cloud_webdav` and `local_index`. | Keep `backgroundSyncSupported: false` until native worker adapters are implemented and device-tested. |
| **APK Signature Scheme v4 (`.idsig`) & Verity Chunk Digests** | `unsupported` | v4 requires external `.idsig` sidecar files; v2/v3 Merkle + v1 MANIFEST.MF are cryptographically verified. | Explicitly reported `unsupported` in `apkSignatureVerifier.ts`. |
| **RAR/RAR5 Extraction & Creation** | `unsupported` (Licensing Boundary) | RARLAB's UnRAR source license restricts redistribution under permissive open-source terms. | Magic-byte detection (`rar4`/`rar5`) implemented; extraction/creation honestly reported `unsupported`. |
| **Video & Lossy Audio Transcoding** | `unsupported` (Licensing & Size Boundary) | FFmpeg introduces LGPL/GPL compliance and multi-ABI binary size overhead. | Binary probing + lossless PCM WAV trim supported; general transcoding explicitly rejected via `rejectUnsupportedTranscoding()`. |
| **SMB2 / SMB3 (CIFS) Client** | `unsupported` (Dependency Security Boundary) | No maintained Node SMB2/3 library exists (`@marsaud/smb2` unmaintained since 2022; SMB1 prohibited). | Explicitly reported via `SMB_PROTOCOL_STATUS`; live SFTP, FTPS, FTP, and WebDAV are supported. |
| **PDF OCR & Full Java/Kotlin DEX Decompilation** | `unsupported` (Scope Boundary) | No OCR engine/language packs or JADX decompiler bundled in lightweight Capacitor/Node runtime. | Scanned-PDF detection and verified DEX structural inspection + Dalvik opcode preview (`isDecompiled: false`) provided honestly. |

---

## Historical Part 6 Final Status — 2026-12-15 (`v2.7.0` / `versionCode 23`)

> All Part 1–6 in-scope security hardening, storage/SAF/WebDAV integration, transactional SQLite v4 migrations, large-folder virtualization, CI/dry-run safeguards, 79-tool suite, and automated tests are implemented and host/CI verified (**228/228** Node/TS tests, **32/32** Android JVM unit tests, `lintDebug` 0 errors, `npm run release:dry-run` 11/11, fail-closed `assembleRelease`, and `assembleDebug` passing). Remaining items below are strictly external configuration, physical-device QA, or intentional codec/protocol boundaries.

| Item | Status | Reason / Blocker | Next Action |
| --- | --- | --- | --- |
| **Android Emulator & Physical Device QA** | `NOT IMPLEMENTED` | No Android emulator or physical device is attached to this container. | Install `app-debug.apk` (or CI-signed release APK) and execute the physical-device checklist in `TEST_REPORT.md` on Android 11–15 hardware. |
| **Production Signing Secrets (`production-android-release` Environment) & Signed Release APK** | `BLOCKED BY EXTERNAL CONFIGURATION` | Production keystore, passwords, alias, and `ANDROID_SIGNING_CERT_SHA256` are not configured in this workspace. | Configure all 5 secrets in the protected `production-android-release` GitHub Environment before tagging `v2.7.0`. |
| **GitHub `main` Branch Protection & `v*` Tag Ruleset** | `MANUAL ACTION REQUIRED` | GitHub repository settings and `.git` metadata are not accessible from this container. | Configure manually in GitHub Settings using the exact steps in `README.md`. |
| **Proprietary RAR / Video Transcoding / Lossy Audio Transcoding / PDF OCR / Dalvik Decompilation** | `PARTIALLY IMPLEMENTED` (Intentional Scope Boundary) | Open-source/lightweight web+Capacitor runtime omits non-free RAR codecs, FFmpeg/MediaCodec transcoders, OCR engines, and Java/Smali decompilers. | Disclosed honestly across `TOOL_REGISTRY` (`partially_supported`), UI banners, and `TOOL_IMPLEMENTATION_STATUS.md`. |
| **OneDrive, Dropbox, S3, SMB, FTP, FTPS Live Clients** | `BLOCKED BY EXTERNAL CONFIGURATION` | External OAuth app registrations and native SMB/FTP protocol drivers are not provisioned. | Honestly labeled without simulation; Google Drive, WebDAV, and SFTP are live. |
| **Future `multer@2.x` Maintenance Upgrade** | `PARTIALLY IMPLEMENTED` (Deferred Advisory) | `multer@1.4.5-lts.2` has 0 `npm audit` vulnerabilities but prints an upstream npm deprecation notice. | Plan a dedicated maintenance PR upgrading to `multer@2.x` with full multipart upload regression coverage. |

---

## Historical Record — Part 1 (`v2.5.0` / `versionCode 21`, 2026-12-14)

| Item | Status | Reason / Blocker | Next Action |
| --- | --- | --- | --- |
| **GitHub `main` Branch Protection & `v*` Tag Ruleset** | `MANUAL ACTION REQUIRED` | GitHub repository settings are not accessible from this workspace container. | Configure manually in GitHub Settings using the exact steps in `README.md`. |
| **Production Signing Secrets (`production-android-release` Environment)** | `BLOCKED BY EXTERNAL CONFIGURATION` | Production keystore, passwords, alias, and `ANDROID_SIGNING_CERT_SHA256` are not configured in this environment. | Configure all 5 secrets in the protected `production-android-release` GitHub Environment; workflow fails closed until configured. |
| **Emulator & Physical Android Device Verification** | `NOT IMPLEMENTED` | No Android emulator or physical device is attached to this container. | Execute native Android QA checklist on Android 11–15 emulator and physical device after CI APK compilation. |

---

## Historical Record — `v2.2.0` (`versionCode 16`)

> Historical snapshot following Master File 1 (`v2.2.0` / `versionCode 16`). Note: `7z-wasm` (7Z/BZ2/XZ) and SFTP (`ssh2`) were subsequently implemented in `v2.3.0`.

### 1. Completed in v2.2.0 (Master File 1)

1. **Strict Native WebView Origin Validation & Navigation Guard** (`OriginValidator.java`, `MainActivity.java`, `capacitor.config.ts`, release & debug `network_security_config.xml`) — **DONE**
2. **Android Keystore AES-256-GCM Credential Vault & Explicit WebDAV HTTP Opt-In / Downgrade Prevention** (`SecureCredentialStore.java`, `standaloneCloudEngine.ts`, `cloudAndBackupService.ts`, `ConnectedProvidersSection.tsx`) — **DONE**
3. **Hardened Native & Node LAN HTTP Share Server + Persistent Active-Share UI Banner** (`LanShareServer.java`, `server/lib/lanShareService.ts`, `NetworkToolsWorkspace.tsx`, `App.tsx`) — **DONE**
4. **Native Bridge SAF Write-Grant Enforcement, Package/Activity Validation & Non-Overwriting FileProvider Staging** (`MainActivity.java`, `ApkInspector.java`, `InstalledAppsManager.java`, `BackgroundSyncWorker.java`) — **DONE**
5. **Complete `cloud_sandbox` Removal, Deployed Firestore Rules & Legacy Bookmark Compatibility** (`firestore.rules`, `firebase-blueprint.json`, `firestoreSyncService.ts`, `FirebaseContext.tsx`) — **DONE**
6. **Storage Permission Lifecycle Manager, Cache Invalidation & Settings → Storage Access UI** (`storagePermissionManager.ts`, `standaloneStorage.ts`, `SettingsView.tsx`, `App.tsx`) — **DONE**
7. **Canonical `v2.2.0` (`versionCode 16`) Synchronization, `package-lock.json` Generation & Strict CI vs. Signed Release Workflow Separation** (`.github/workflows/ci.yml`, `.github/workflows/android-apk-release.yml`) — **DONE**

---

## 2. Remaining Unimplemented, Deferred, or Environment-Blocked Items

| Item | Status | Reason / Blocker | Honest Handling |
|---|---|---|---|
| **Android APK Compilation (`assembleDebug` / `assembleRelease`)** | **INTENTIONALLY DEFERRED + NO SDK IN CONTAINER** | User explicitly instructed not to build the APK yet (`there are two more files to be sent then build the app`); container also has no JDK/Gradle/Android SDK. | All Java, Gradle, XML, and workflow changes are validated by static/unit tests and ready for compilation once remaining files arrive and build runs in CI/Android Studio. |
| **Physical Android Device / Emulator QA** | **BLOCKED BY ENVIRONMENT** | Container provides Node.js + headless Chromium only (no Android emulator/device). | Native `OriginValidator`, `SecureCredentialStore`, `LanShareServer`, SAF/All Files Access transitions, WorkManager, and MediaStore must be verified on a real Android 11–15 device once APK is built. |
| **GitHub Repository Branch Protection (`main`) & Signing Secrets** | **MANUAL REPO ADMIN ACTION** | GitHub branch rulesets and Actions secrets cannot be modified from local files. | Exact checklist documented in `README.md` and `KNOWN_LIMITATIONS.md`. |
| **Git Commit & Release Tag (`v2.2.0`)** | **BLOCKED BY ENVIRONMENT** | `.git` is not initialized in `/app/applet`. | Version `2.2.0` (`versionCode 16`) is synchronized across all files ready for commit/tag in a Git clone. |
| **7Z / RAR / BZIP2 / XZ Archive Codecs** | **BLOCKED BY CODECS** | No `7z`, `unrar`, `bzip2`, or `xz` binaries/WASM decoders bundled. | Reported honestly via `GET /api/archives/capabilities` and Archive UI. |
| **OneDrive / Dropbox / Amazon S3 / SFTP / SMB / FTPS / FTP Live Clients** | **BLOCKED BY EXTERNAL CREDENTIALS / DRIVERS** | External OAuth apps and native protocol drivers not provisioned. | Honestly labeled `Requires Setup` without simulation; Google Drive + WebDAV are live. |
| **Full APK v2/v3/v4 Cryptographic Verification & DEX Decompilation / FFmpeg Transcoding** | **PARTIAL BY DESIGN** | Browser/Node runtime parses v1 PKCS#7 certs, v2/v3 block markers, DEX headers, video thumbs, and lossless WAV trim without bundling FFmpeg or decompilers. | Disclosed honestly in `TOOL_IMPLEMENTATION_STATUS.md` and UI workspaces. |
