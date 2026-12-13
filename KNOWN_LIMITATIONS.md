# Known Limitations — ZManager v1.4.0 (`versionCode 11`)

1. **No Android SDK / JDK / Gradle in Workspace Container**
   - This workspace container provides Node.js v22 only (no `java`, `javac`, `gradle`, or `ANDROID_HOME`).
   - All native Android Java (`MainActivity.java`, `BackgroundSyncWorker.java`, `SyncWorkScheduler.java`, `MediaStoreIndexer.java`, `WorkManagerAndMediaStoreTest.java`), XML, Gradle, and GitHub Actions changes were validated via Node/static contract tests (`src/lib/apkReleaseConfig.test.ts`, `src/lib/androidNativeFeatures.test.ts`), **not** compiled into an APK or executed on a physical Android device/emulator here.
   - Physical device / emulator verification is required for: AndroidX WorkManager background execution across process death/reboot, Scoped MediaStore permission dialogs (Android 13/14/15 including Partial Photo Access), SAF document tree picker, `PackageManager` external app launch, and FileProvider sharing.
   - To produce signed APKs, run `.github/workflows/android-apk-release.yml` with the 4 required repository signing secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) on a matching `v1.4.0` tag, or build locally in Android Studio.

2. **Backend Not Deployed (Local Development Only)**
   - The Express + SQLite backend is intentionally configured for local development (`npm run dev` on `http://localhost:3000`) and is not deployed to any hosting provider.
   - Production hosting configuration remains separated in `.env.example` (Section 2) for when deployment is desired later.

3. **No `.git` Repository in Workspace Container**
   - The app version was bumped cleanly from `1.3.1` (`versionCode 10`) to **`1.4.0` (`versionCode 11`)** across `package.json`, `package-lock.json`, `android/app/build.gradle`, `server.ts`, `src/lib/api.ts`, `src/components/SettingsView.tsx`, `src/lib/apkReleaseConfig.test.ts`, and all documentation.
   - Because `.git` is not initialized in this workspace container, creating the Git commit and annotated `v1.4.0` tag must be done from a cloned Git checkout.

4. **Legacy Binary Spreadsheet Formats (`.xls`, `.xlsb`, `.ods`)**
   - After replacing the vulnerable `xlsx` package with `exceljs@4.4.0` (resolving all npm audit advisories), the built-in spreadsheet editor natively reads and writes `.xlsx`, `.csv`, and `.tsv`. Legacy binary `.xls`, `.xlsb`, and `.ods` files are explicitly rejected with a clear message instructing conversion to `.xlsx` or `.csv`.

5. **Archive Formats (`7Z`, `RAR`, `BZIP2`, `XZ`)**
   - **ZIP**, **TAR**, **TAR.GZ**, and **GZIP (`.gz`)** are fully supported with patched `tar@8.1.8` (`strict: true`), streaming decompression-bomb guards, and atomic staging rollback.
   - **7Z**, **RAR**, **BZIP2**, and **XZ** are not supported because native codec binaries/WASM decoders are not bundled; they are explicitly reported as unsupported via `GET /api/archives/capabilities` and the Archive Tools UI.

6. **Third-Party Cloud & Network Protocols**
   - **WebDAV** supports full SSRF-safe CRUD (`PROPFIND`, `GET`, `PUT`, `MKCOL`, `MOVE`, `DELETE`) with optional LAN/NAS opt-in.
   - **Firebase Auth** (Email/Password + Google Sign-In) is active.
   - **Google Drive direct file browsing**, **OneDrive**, **Dropbox**, **Amazon S3**, **SFTP**, **SMB**, **FTPS**, and **FTP** require external OAuth client credentials or native protocol drivers not provisioned in this workspace and are honestly labeled in the Cloud Storage status matrix. Obsolete `cloud_sandbox` has been permanently removed.

7. **Optional Root Mode**
   - Requires a rooted Android device with `su` accessible; on non-rooted devices or web runtimes, `checkRootAvailability()` honestly reports unavailable without interrupting normal storage features.
