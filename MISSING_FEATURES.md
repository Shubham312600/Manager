# Missing & Incomplete Features Analysis — ZManager v2.2.0 (`versionCode 16`)

> Updated for **`v2.2.0` (`versionCode 16`)** following completion of Master File 1 (Security, Native Android Hardening, Reliability, Documentation & Release Engineering).

---

## 1. Completed in v2.2.0 (Master File 1)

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
