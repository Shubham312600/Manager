# Known Limitations — ZManager v2.1.0 (`versionCode 15`)

1. **No Android SDK / JDK / Gradle in Workspace Container**
   - This workspace container provides Node.js v22 only (no `java`, `javac`, `gradle`, or `ANDROID_HOME`).
   - All native Android Java (`MainActivity.java`, `LanShareServer.java`, `ApkInspector.java`, `InstalledAppsManager.java`, `BackgroundSyncWorker.java`, `SyncWorkScheduler.java`, `MediaStoreIndexer.java`, `WorkManagerAndMediaStoreTest.java`), XML, Gradle, and GitHub Actions changes were validated via Node/static contract tests (`src/lib/apkReleaseConfig.test.ts`, `src/lib/androidNativeFeatures.test.ts`, `src/lib/standaloneBackendEngines.test.ts`), **not** compiled into an APK or executed on a physical Android device/emulator here.
   - Physical device / emulator verification is required for: `LanShareServer` on-device Wi-Fi HTTP sharing, `ApkInspector` (`PackageManager.getPackageArchiveInfo`), `InstalledAppsManager` (Android 11+ `<queries>` app listing, launch, App Info settings, `FileProvider` APK sharing), AndroidX WorkManager background execution across process death/reboot, Scoped MediaStore permission dialogs (Android 13/14/15 including Partial Photo Access), SAF document tree picker, and `PackageManager` external app launch.
   - To produce signed APKs, run `.github/workflows/android-apk-release.yml` with the 4 required repository signing secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) on a matching `v2.1.0` tag (or push to `main`), or build locally in Android Studio.

2. **Backend Not Deployed (Local Web Development + Full On-Device Android Engines)**
   - On Android APK builds, all file management, archive, crypto/vault, APK analysis, WebDAV cloud, and Wi-Fi LAN Share features execute natively on-device without requiring an external backend server.
   - For desktop web development, the Express + SQLite backend is intentionally configured to run locally (`npm run dev` on `http://localhost:3000`) and is not deployed to any hosting provider. Production hosting configuration remains separated in `.env.example` (Section 2).

3. **No `.git` Repository in Workspace Container**
   - The app version was bumped cleanly from `2.0.0` (`versionCode 14`) to **`2.1.0` (`versionCode 15`)** across `package.json`, `package-lock.json`, `android/app/build.gradle`, `server.ts`, `src/lib/api.ts`, `src/components/SettingsView.tsx`, `src/components/tools/CodeToolsWorkspace.tsx`, `BackgroundSyncWorker.java`, `.github/workflows/android-apk-release.yml`, automated version tests, `CHANGELOG.md`, and `KNOWN_LIMITATIONS.md`.
   - Because `.git` is not initialized in this workspace container, creating the Git commit and annotated `v2.1.0` tag must be done from a cloned Git checkout.

4. **Tools & Utilities Partial / Codec / Native Scope (See `TOOL_IMPLEMENTATION_STATUS.md`)**
   - **APK Signature Verification**: Both the desktop server and on-device standalone analyzer extract v1 JAR PKCS#7 X.509 certificates and check APK Signing Block v2/v3 markers; full cryptographic v2/v3/v4 Merkle signature verification requires Android `apksigner` or Android `PackageManager`.
   - **DEX Inspection**: Parses binary `classes*.dex` headers and counts; full Smali/Java bytecode decompilation is not bundled.
   - **Video & Audio Processing**: Local browser tools support video metadata/PNG keyframe extraction and lossless PCM WAV trimming; full H.264/HEVC video compression or MP3/AAC audio transcoding requires FFmpeg or Android `MediaCodec`.
   - **App Manager**: Requires the native Android Capacitor runtime (`InstalledAppsManager.java`) and displays an honest Android-only notice in desktop web browsers.
   - **Secure Deletion on Flash Storage**: Modern SSDs, eMMC/UFS flash storage, and Android File-Based Encryption do not guarantee multi-pass magnetic-disk wiping; ZManager discloses this honestly rather than faking DoD/Gutmann shredding.

5. **Legacy Binary Spreadsheet Formats (`.xls`, `.xlsb`, `.ods`)**
   - After replacing the vulnerable `xlsx` package with `exceljs@4.4.0` (resolving all npm audit advisories), the built-in spreadsheet editor natively reads and writes `.xlsx`, `.csv`, and `.tsv`. Legacy binary `.xls`, `.xlsb`, and `.ods` files are explicitly rejected with a clear message instructing conversion to `.xlsx` or `.csv`.

6. **Archive Formats (`7Z`, `RAR`, `BZIP2`, `XZ`)**
   - **ZIP**, **TAR**, **TAR.GZ**, and **GZIP (`.gz`)** are fully supported with patched `tar@8.1.8` (`strict: true`), streaming decompression-bomb guards, and atomic staging rollback.
   - **7Z**, **RAR**, **BZIP2**, and **XZ** are not supported because native codec binaries/WASM decoders are not bundled; they are explicitly reported as unsupported via `GET /api/archives/capabilities` and the Archive Tools UI.

7. **Third-Party Cloud & Network Protocols**
   - **Google Drive** (via Firebase Google Sign-In OAuth token) supports live quota reading (`storageQuota`), file browsing, upload with progress/cancel, search, and transfer with local/WebDAV storage.
   - **WebDAV** supports full SSRF-safe CRUD (`PROPFIND`, `GET`, `PUT`, `MKCOL`, `MOVE`, `DELETE`), RFC 4331 quota queries (when supported by the remote server), bounded search, local↔WebDAV transfers, two-way SHA-256 folder sync, and optional LAN/NAS opt-in.
   - **OneDrive**, **Dropbox**, **Amazon S3**, **SFTP**, **SMB**, **FTPS**, and **FTP** require external OAuth client registrations or native protocol drivers not provisioned in this workspace and are honestly labeled `Requires Setup` in both the Cloud Storage and Network Utilities screens. Obsolete `cloud_sandbox` remains permanently removed.

8. **Optional Root Mode**
   - Requires a rooted Android device with `su` accessible; on non-rooted devices or web runtimes, `checkRootAvailability()` honestly reports unavailable without interrupting normal storage features.
