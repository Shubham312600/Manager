# Known Limitations — ZManager

## Current Limitations — 2026-12-15 (`v2.9.0` / `versionCode 25`, GitHub Releases Repair, Preview Pre-Releases & Strict Workflow YAML Validation)

1. **Physical Android Device & Emulator Verification Not Executed in Container (`NOT IMPLEMENTED`)**:
   - JDK 21 and Android SDK (`/opt/android/sdk`, Build-Tools 34.0.0, Platform 35) are installed in this container — allowing `npx cap sync android`, fail-closed `assembleRelease` verification, `./gradlew testDebugUnitTest` (**35/35 passed**), `./gradlew lintDebug` (**0 errors**, 11 advisory Capacitor template resource warnings), and `./gradlew assembleDebug` (`app-debug.apk` 8.2 MB built and checked via `aapt2`).
   - However, there is **no Android emulator or physical device** attached. All runtime Android hardware/OS flows (`OriginValidator`, `OriginGuardingWebViewClient`, `SecureCredentialStore` AndroidKeyStore, `BiometricVaultManager` Jetpack Biometric enrollment status, `SafStorageManager` Jetpack DocumentFile + SD/USB OTG & SAF sync in `BackgroundSyncWorker`, `LanShareServer` Wi-Fi RFC 1918 binding, `DeviceDiagnosticsManager`, `ApkInspector.launchSystemApkInstaller`, `InstalledAppsManager`, Android 11–15 permissions, and process-death recovery) require verification on real Android devices (see checklist in `TEST_REPORT.md`).
2. **Production Signing Secrets, Signed Release APK, Branch Protection & `.git` Metadata (`BLOCKED BY EXTERNAL CONFIGURATION` / `MANUAL ACTION REQUIRED`)**:
   - Production signing credentials (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `ANDROID_SIGNING_CERT_SHA256`) and GitHub `main`/`v*` rulesets remain external to this container; both `android/app/build.gradle` and `.github/workflows/android-apk-release.yml` intentionally **fail closed** until configured. (Pushes to `main` automatically publish clearly labeled Debug Preview Pre-Releases via `.github/workflows/android-debug-prerelease.yml` under `preview-v<version>`.)
   - Because `.git` is not initialized in `/app/applet`, Git commits, pushes, and annotated release tags (`v2.9.0`) must be performed from a cloned Git repository.
3. **Remaining Capacitor Template Android Lint Advisories**:
   - `./gradlew lintDebug` passes with **0 errors** and **0 Java/Manifest/Security/Monochrome icon warnings** (down from 41 total warnings to 11). The 11 remaining non-fatal advisories are strictly default Capacitor template resource hints (`UnusedResources` and default `splash.png` / `ic_launcher_round.png` bitmap resource notices).
   - `npm audit --omit=dev` exits `0` with **`found 0 vulnerabilities`** and zero deprecated production packages (`multer` upgraded to `^2.5.0`).
4. **Heuristic File Safety Check, Offline APK Signature Scope & Perceptual Image Similarity**:
   - `file_safety_check` is strictly a local, non-executing structural heuristic check and **NOT** an antivirus or malware scanner.
   - Static JS/Node APK inspection parses v1 JAR PKCS#7 X.509 certificates, detects `v1`/`v2`/`v3`/`v4` artifacts, validates DEX headers (`isDecompiled: false`), and compares trusted publisher SHA-256 fingerprints, but reports `cryptographicallyVerified: false` offline (full v2/v3/v4 Merkle proof verification requires Android `apksigner` or `PackageManager`).
   - 64-bit dHash similar-image clustering is strictly manual review (capped at 120 images, ≤25 MB each per scan) and never auto-deletes files.
5. **Intentional Codec, Protocol & Runtime Boundaries**:
   - Proprietary `.rar`/RAR5 extraction, H.264/HEVC video re-encoding, lossy MP3/AAC audio transcoding, PDF OCR, Dalvik-to-Java/Smali decompilation, and unconfigured external cloud/SMB/FTP/FTPS providers remain explicitly labeled and undisclosed simulation is strictly prohibited (see `TOOL_IMPLEMENTATION_STATUS.md`).

---

## Historical Release & Environment Limitations — 2026-12-14 (`v2.5.0` / `versionCode 21`, Part 1)

1. **Production Signing Secrets & Protected GitHub Environment (`BLOCKED BY EXTERNAL CONFIGURATION` / `MANUAL ACTION REQUIRED`)**:
   - Production signing credentials (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `ANDROID_SIGNING_CERT_SHA256`) are not present in this workspace and cannot be inspected or modified from here.
   - `.github/workflows/android-apk-release.yml` intentionally **fails closed** until all 5 secrets are configured in the **`production-android-release`** GitHub Environment. No Debug APK fallback is permitted.
   - A local untracked `debug.keystore` file exists in the workspace root (ignored by `.gitignore` `*.keystore`); it is not a production keystore and must never be committed or used for release signing.
2. **GitHub Branch Protection (`main`) & Tag Protection (`v*`) (`MANUAL ACTION REQUIRED`)**:
   - GitHub API / `gh` CLI and `.git` metadata are not accessible from this container. Branch protection on `main` and tag rulesets on `v*` cannot be verified or changed automatically and must be configured manually in GitHub UI (see `README.md`).
3. **GitHub Actions Commit-SHA Pinning Policy**:
   - Workflows currently reference verified major action versions (`actions/checkout@v4`, `actions/setup-node@v4`, `actions/setup-java@v4`, `android-actions/setup-android@v3`, `gradle/actions/setup-gradle@v4`, `actions/upload-artifact@v4`, `actions/download-artifact@v4`, `softprops/action-gh-release@v2`). Immutable full commit-SHA pinning with version comments is recommended once verified against upstream action releases in an internet-connected git workflow.

---

## Historical Limitations Record (`v2.4.0` / `versionCode 19`)

1. **No Android SDK / JDK / Gradle in Workspace Container (Capacitor Synced; Compile APK in CI or Android Studio)**
   - The production web bundle has been built (`npm run build`) and synced into `android/app/src/main/assets/public/` via `npx cap sync android` for `v2.4.0` (`versionCode 19`).
   - However, this Linux container provides Node.js v22 only (no `java`, `javac`, `gradle`, or `ANDROID_HOME`), so `./gradlew testDebugUnitTest assembleDebug` / `assembleRelease` cannot be executed inside this container and must run via GitHub Actions (`.github/workflows/ci.yml` / `android-apk-release.yml`) or local Android Studio.
   - All native Android Java classes (`OriginValidator.java`, `SecureCredentialStore.java`, `BiometricVaultManager.java`, `SafStorageManager.java`, `MainActivity.java`, `LanShareServer.java`, `ApkInspector.java`, `InstalledAppsManager.java`, `BackgroundSyncWorker.java`, `SyncWorkScheduler.java`, `MediaStoreIndexer.java` and their JUnit tests) were validated via Node/static contract checks, **not** compiled into an APK or executed on a physical Android device/emulator here.
   - Physical device / emulator verification is required once the APK is compiled for: `OriginValidator` & `OriginGuardingWebViewClient` navigation blocking, hardware-backed `AndroidKeyStore` AES-256-GCM encryption & `BiometricVaultManager` keyguard status, `SafStorageManager` SD Card / USB OTG SAF tree grants & removable-media broadcasts, `LanShareServer` direct Wi-Fi RFC 1918 binding, Android 11–15 All Files Access, `ApkInspector`, `InstalledAppsManager`, WorkManager background execution, and Scoped MediaStore permission dialogs.

2. **Manual GitHub Repository Settings Required (`main` Branch Protection & Signing Secrets)**
   - GitHub Branch Protection / Rulesets and Actions Secrets cannot be modified from repository source files. Before publishing a production release, configure manually in GitHub (see updated 5-secret & `production-android-release` checklist in `README.md`).

3. **No `.git` Repository in Workspace Container**
   - Because `.git` is not initialized in `/app/applet`, creating Git commits and annotated release tags must be performed from a cloned Git repository.

4. **LAN HTTP Share Transport & Container Network Constraints**
   - LAN HTTP Share uses unencrypted HTTP over the local Wi-Fi/LAN network by design (read-only by default; opt-in Two-Way Receive `allowUpload: true` writes only inside the shared subfolder with non-overwriting collision renames, 50 MB cap, and constant-time 192-bit token auth). Do not use on untrusted public Wi-Fi.
   - In single-interface or link-local-only container environments (such as this sandbox container, which exposes only `127.0.0.1` and `169.254.*`), `POST /api/tools/lan-share/start` intentionally fails closed (`400`) rather than binding `0.0.0.0` or link-local addresses.

5. **WebDAV Credential Persistence in Browser-Only Mode**
   - On native Android, WebDAV credentials are encrypted in hardware-backed `AndroidKeyStore` (AES-256-GCM + AAD) and persist across restarts until deleted or invalidated.
   - In desktop/mobile browser-only standalone mode (without Android Keystore or local backend), WebDAV passwords are kept strictly in runtime memory (never written to `localStorage` or `sessionStorage`) and must be re-entered after a full browser tab reload.

6. **Tools & Utilities Partial / Codec / Native Scope (See `TOOL_IMPLEMENTATION_STATUS.md`)**
   - **APK Signature Verification**: Performs 3-stage reporting (detects v1/v2/v3/v4 artifacts, extracts v1 JAR PKCS#7 X.509 certificates, and honestly reports `cryptographicallyVerified: false` in static JS/Node analysis). Full cryptographic v2/v3/v4 Merkle proof verification requires Android `apksigner` or Android `PackageManager`.
   - **DEX Inspection**: Parses binary `classes*.dex` headers, class names, and printable strings; full Smali/Java bytecode decompilation is not bundled.
   - **PDF OCR**: PDF Studio supports full local inspect, merge, split/extract, rotate/reorder, and PNG/JPEG page export; optical character recognition (OCR) for scanned image-only PDFs is not bundled and is explicitly disclosed.
   - **File Version History Scope**: App-managed local storage snapshots only (up to 15 versions/file, 25 MB/file cap); external cloud providers manage their own revision histories.
   - **Video & Audio Processing**: Supports video metadata/PNG keyframe capture and lossless PCM WAV trimming; full H.264/HEVC or MP3/AAC transcoding requires FFmpeg or Android `MediaCodec`.
   - **App Manager**: Requires the native Android Capacitor runtime (`InstalledAppsManager.java`) and displays an honest Android-only notice in desktop web browsers.
   - **Secure Deletion on Flash Storage**: Modern SSDs, eMMC/UFS flash storage, and Android File-Based Encryption do not guarantee multi-pass magnetic-disk wiping; ZManager discloses this honestly rather than faking shredding.

7. **Archive Formats (`RAR`) & Legacy Spreadsheets (`.xls`, `.xlsb`, `.ods`)**
   - **ZIP**, **7Z** (including optional AES-256 password protection), **TAR**, **TAR.GZ**, **TAR.BZ2**, **TAR.XZ**, **GZIP (`.gz`)**, **BZIP2 (`.bz2`)**, and **XZ (`.xz`)** are fully supported on the Node backend (`7z-wasm` + `tar@8.1.8` + `jszip`).
   - **RAR / RAR5** uses a proprietary codec license not bundled in open-source `7z-wasm` and is explicitly reported as unsupported via `GET /api/archives/capabilities`.
   - Built-in spreadsheet editor (`exceljs@4.4.0`) supports `.xlsx`, `.csv`, and `.tsv`; legacy `.xls`/`.xlsb`/`.ods` are rejected with a clear conversion prompt.

8. **Third-Party Cloud Protocols & Optional Root Mode**
   - **Google Drive**, **WebDAV** (HTTPS default, explicit per-connection HTTP opt-in), and **SFTP (SSH)** (with strict SHA-256 host-key pinning, password or SSH private-key authentication, and SSRF protection) are live and supported.
   - **OneDrive**, **Dropbox**, **Amazon S3**, **SMB**, **FTPS**, and **FTP** require external OAuth registrations or native protocol drivers and are honestly labeled without simulation. Obsolete `cloud_sandbox` is permanently removed.
   - Optional Root Mode requires a rooted Android device with `su` accessible; non-rooted devices report unavailable cleanly.
