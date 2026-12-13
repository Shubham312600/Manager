# Known Limitations — ZManager v2.2.0 (`versionCode 16`)

1. **Android APK Build Deferred & No Android SDK / JDK / Gradle in Workspace Container**
   - Per explicit user instruction, Android APK compilation (`./gradlew assembleDebug` / `assembleRelease` / `npm run android:apk:*`) was **intentionally not executed** because additional specification files will be applied before building the APK.
   - In addition, this workspace container provides Node.js v22 only (no `java`, `javac`, `gradle`, or `ANDROID_HOME`).
   - All native Android Java (`OriginValidator.java`, `SecureCredentialStore.java`, `MainActivity.java`, `LanShareServer.java`, `ApkInspector.java`, `InstalledAppsManager.java`, `BackgroundSyncWorker.java`, `SyncWorkScheduler.java`, `MediaStoreIndexer.java`, `OriginValidatorTest.java`, `LanShareServerSecurityTest.java`, `WorkManagerAndMediaStoreTest.java`), XML, Gradle, and GitHub Actions changes were validated via Node/static contract tests (`src/lib/apkReleaseConfig.test.ts`, `src/lib/nativeSecurityHardening.test.ts`, `src/lib/androidNativeFeatures.test.ts`, `src/lib/standaloneBackendEngines.test.ts`), **not** compiled into an APK or executed on a physical Android device/emulator here.
   - Physical device / emulator verification is required once the APK is compiled for: `OriginValidator` & `OriginGuardingWebViewClient` WebView navigation blocking, hardware-backed `AndroidKeyStore` AES-256-GCM encryption & key-invalidation recovery (`REAUTH_REQUIRED`), `LanShareServer` direct Wi-Fi RFC 1918 binding and network-drop stop, Android 11–15 All Files Access & SAF grant/revocation transitions, removable SD/USB disconnect recovery, `ApkInspector`, `InstalledAppsManager`, WorkManager background execution, and Scoped MediaStore permission dialogs.

2. **Manual GitHub Repository Settings Required (`main` Branch Protection & Signing Secrets)**
   - GitHub Branch Protection / Rulesets and Actions Secrets cannot be modified from repository source files. Before publishing a production release, configure manually in GitHub:
     - Protect `main`: require PR before merging, require CI status check **`Typecheck, Tests, Rules Lint, Web Build & Debug APK`** (`.github/workflows/ci.yml`), block force pushes and branch deletions.
     - Protect `v*` release tags via a Tag Ruleset restricted to maintainers.
     - Configure all 4 persistent signing secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) in **Settings → Secrets and variables → Actions** (`.github/workflows/android-apk-release.yml` intentionally fails closed if any secret is missing).

3. **No `.git` Repository in Workspace Container**
   - Canonical version `2.2.0` (`versionCode 16`) is synchronized across `package.json`, `package-lock.json`, `android/app/build.gradle`, `server.ts`, `src/lib/api.ts`, `src/components/SettingsView.tsx`, `src/components/tools/CodeToolsWorkspace.tsx`, `BackgroundSyncWorker.java`, `.github/workflows/android-apk-release.yml`, automated version tests, and all 14 documentation files.
   - Because `.git` is not initialized in `/app/applet`, no Git commit SHA exists in this container; creating the Git commit and annotated `v2.2.0` tag must be performed from a cloned Git repository.

4. **LAN HTTP Share Transport & Container Network Constraints**
   - LAN HTTP Share uses unencrypted HTTP over the local Wi-Fi/LAN network by design (requiring explicit user confirmation, subfolder scoping, 192-bit rotated tokens, read-only `GET`/`HEAD`, per-IP auth throttling, and a persistent top Stop banner). Do not use on untrusted public Wi-Fi.
   - In single-interface or link-local-only container environments (such as this sandbox container, which exposes only `127.0.0.1` and `169.254.*`), `POST /api/tools/lan-share/start` intentionally fails closed (`400`) rather than binding `0.0.0.0` or link-local addresses.

5. **WebDAV Credential Persistence in Browser-Only Mode**
   - On native Android, WebDAV credentials are encrypted in hardware-backed `AndroidKeyStore` (AES-256-GCM + AAD) and persist across restarts until deleted or invalidated.
   - In desktop/mobile browser-only standalone mode (without Android Keystore or local backend), WebDAV passwords are kept strictly in runtime memory (never written to `localStorage` or `sessionStorage`) and must be re-entered after a full browser tab reload.

6. **Tools & Utilities Partial / Codec / Native Scope (See `TOOL_IMPLEMENTATION_STATUS.md`)**
   - **APK Signature Verification**: Extracts v1 JAR PKCS#7 X.509 certificates and checks APK Signing Block v2/v3 markers; full cryptographic v2/v3/v4 Merkle proof verification requires Android `apksigner` or Android `PackageManager`.
   - **DEX Inspection**: Parses binary `classes*.dex` headers and counts; full Smali/Java bytecode decompilation is not bundled.
   - **Video & Audio Processing**: Supports video metadata/PNG keyframe capture and lossless PCM WAV trimming; full H.264/HEVC or MP3/AAC transcoding requires FFmpeg or Android `MediaCodec`.
   - **App Manager**: Requires the native Android Capacitor runtime (`InstalledAppsManager.java`) and displays an honest Android-only notice in desktop web browsers.
   - **Secure Deletion on Flash Storage**: Modern SSDs, eMMC/UFS flash storage, and Android File-Based Encryption do not guarantee multi-pass magnetic-disk wiping; ZManager discloses this honestly rather than faking shredding.

7. **Archive Formats (`7Z`, `RAR`, `BZIP2`, `XZ`) & Legacy Spreadsheets (`.xls`, `.xlsb`, `.ods`)**
   - **ZIP**, **TAR**, **TAR.GZ**, and **GZIP (`.gz`)** are fully supported (`tar@8.1.8`, `strict: true`, decompression-bomb guard, atomic staging rollback). **7Z**, **RAR**, **BZIP2**, and **XZ** are explicitly reported as unsupported via `GET /api/archives/capabilities`.
   - Built-in spreadsheet editor (`exceljs@4.4.0`) supports `.xlsx`, `.csv`, and `.tsv`; legacy `.xls`/`.xlsb`/`.ods` are rejected with a clear conversion prompt.

8. **Third-Party Cloud Protocols & Optional Root Mode**
   - **Google Drive** and **WebDAV** (HTTPS default, explicit per-connection HTTP opt-in) are live and supported.
   - **OneDrive**, **Dropbox**, **Amazon S3**, **SFTP**, **SMB**, **FTPS**, and **FTP** require external OAuth registrations or native protocol drivers and are honestly labeled `Requires Setup` without simulation. Obsolete `cloud_sandbox` is permanently removed.
   - Optional Root Mode requires a rooted Android device with `su` accessible; non-rooted devices report unavailable cleanly.
