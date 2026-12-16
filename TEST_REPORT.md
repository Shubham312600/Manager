# Test & Verification Report — ZManager

## Current Verification — 2026-12-15 (`v2.10.0` / `versionCode 28`, Final Remaining Work Hardening)

> All results below reflect exact commands directly executed in `/app/applet` for ZManager **`v2.10.0` (`versionCode 28`)** covering release channel separation, cryptographic APK Signature Scheme v2/v3 verification, hardened DEX structural inspection, RAR4/5 magic detection, binary media probing & atomic PCM WAV trimming, live FTPS/FTP (`basic-ftp@^6.2.6`), unified OneDrive/Dropbox/S3 clients, and strict native Android background-sync allowlisting.

### 1. Executed Host / CI Verification Commands (`v2.10.0` / `versionCode 28`)

| Check | Exact Command Executed | Exit Code | Actual Result |
| --- | --- | ---: | --- |
| **TypeScript Strict Type-Check** | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** — 0 TypeScript errors |
| **Full Automated Node/TS Test Suite** | `npm test` (`tsx --test src/lib/*.test.ts server/lib/*.test.ts firestore.rules.test.ts`) | `0` | **PASS** — **238 passed, 0 failed, 0 cancelled, 0 skipped** (3 suites), including all 9 tests in `server/lib/finalRemainingWork.test.ts` (real APK v2/v3 crypto verification + 1-byte tamper FAIL, real `classes.dex` parsing + corrupt bounds, RAR4/5 magic, MP4/WAV/MP3/FLAC/OGG probing + atomic WAV trim, local RFC 959 FTP server, OneDrive/Dropbox/S3 mock HTTP servers, release channel guards) |
| **Firestore Security Rules Lint** | `npx eslint firestore.rules` | `0` | **PASS** — 0 errors, 0 warnings |
| **Production Dependency Audit** | `npm audit --omit=dev` | `0` | **PASS** — **`found 0 vulnerabilities`** (including `basic-ftp@^6.2.6`) |
| **Read-Only Release Dry-Run Validator** | `npm run release:dry-run` (`node scripts/validate-release-dry-run.mjs`) | `0` | **PASS** — **13/13 checks passed** (`v2.10.0`, `versionCode 28`, `com.nexus.filemanager`, strict YAML 1.2 parse of all 3 workflows, `prerelease: true` & `make_latest: false` on debug preview, fail-closed Gradle & release workflow guards, zero embedded secrets) |
| **Production Web Build** | `npm run build` (`vite build`) | `0` | **PASS** — Built `dist/` cleanly (`1942` modules) |
| **Capacitor Android Sync** | `npx cap sync android` | `0` | **PASS** — Synced `dist/` + 4 Android Capacitor plugins (`@capacitor/app`, `@capacitor/filesystem`, `@capacitor/share`, `@capacitor/status-bar`) |
| **Android JVM Tests, Lint & Debug APK** | `ANDROID_HOME=/opt/android/sdk sh android/gradlew -p android testDebugUnitTest lintDebug assembleDebug --no-daemon` | `0` | **PASS** — **40/40 Android JVM unit tests passed, 0 failed, 0 skipped** across 7 suites (`ExampleUnitTest`: 1, `BiometricVaultManagerTest`: 5, `LanShareServerSecurityTest`: 6, `OriginValidatorTest`: 7, `Part5DiagnosticsAndApkTest`: 5, `SafStorageManagerTest`: 6, `WorkManagerAndMediaStoreTest`: 10); `lintDebug` **0 errors** (11 advisory Capacitor template resource notices); built `android/app/build/outputs/apk/debug/app-debug.apk` (**8.2 MB**, SHA-256 `496528c90bc0edb37c572cdbcd48bed6cd3ca579f64fd6e41cf1f5f0ca8bb327`) |
| **Debug APK Manifest/Metadata Check** | `/opt/android/sdk/build-tools/34.0.0/aapt2 dump badging android/app/build/outputs/apk/debug/app-debug.apk` | `0` | **PASS** — `package: name='com.nexus.filemanager' versionCode='28' versionName='2.10.0'`, `sdkVersion:'23'`, `targetSdkVersion:'35'`, `compileSdkVersion='35'` |
| **Fail-Closed Unsigned Release Check** | `ANDROID_HOME=/opt/android/sdk sh android/gradlew -p android assembleRelease --no-daemon` | `1` *(expected)* | **PASS (Fail-Closed Verified)** — Aborted with `GradleException` at `android/app/build.gradle:91` because production signing secrets are absent |

### 2. Verification Environment Separation (Strict Honesty)
- **Host / CI Verification (`VERIFIED`)**: All commands above executed cleanly with zero failures and zero skipped tests.
- **Physical Android Device & Emulator (`NOT TESTED — physical device required`)**: No Android emulator or physical device is attached to this Linux container. See **`DEVICE_VERIFICATION_REPORT.md`** for the complete **47-case** physical-device verification matrix (all 47 cases honestly marked `NOT TESTED — physical device required`).
- **Live Cloud Providers (`credentials_required`)**: OneDrive, Dropbox, and S3 clients passed mock HTTP integration tests; live provider accounts require external OAuth/API credentials.
- **Signed Production Release APK (`BLOCKED BY EXTERNAL CONFIGURATION`)**: Production signing secrets are absent by design; no git commit, tag, push, GitHub Release, or backend deployment was executed.

---

## Historical Verification Record — 2026-12-15 (`v2.9.0` / `versionCode 25`, GitHub Releases Repair, Debug Preview Pre-Release Workflow & Strict YAML Validation)

> All results below reflect exact commands directly executed in `/app/applet` after fixing the fatal unindented heredoc YAML syntax error in `.github/workflows/android-apk-release.yml`, adding `.github/workflows/android-debug-prerelease.yml`, adding strict YAML 1.2 validation (`yaml@^2.7.0`) to both `npm test` and `npm run release:dry-run`, and bumping ZManager to `v2.9.0` (`versionCode 25`).

### 1. Executed Host / CI Verification Commands (`v2.9.0` / `versionCode 25`)

| Check | Exact Command Executed | Exit Code | Actual Result |
| --- | --- | ---: | --- |
| **TypeScript Strict Type-Check** | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** — 0 TypeScript errors |
| **Full Automated Node/TS Test Suite** | `npm test` (`tsx --test src/lib/*.test.ts server/lib/*.test.ts firestore.rules.test.ts`) | `0` | **PASS** — **229 passed, 0 failed, 0 cancelled, 0 skipped** (3 suites), including strict YAML 1.2 parsing & schema tests for all 3 `.github/workflows/*.yml` files and Debug Preview Pre-Release isolation assertions |
| **Firestore Security Rules Lint** | `npx eslint firestore.rules` | `0` | **PASS** — 0 errors, 0 warnings |
| **Production Dependency Audit** | `npm audit --omit=dev` | `0` | **PASS** — **`found 0 vulnerabilities`** (`yaml@^2.7.0` added strictly to `devDependencies`) |
| **Read-Only Release Dry-Run Validator** | `npm run release:dry-run` (`node scripts/validate-release-dry-run.mjs`) | `0` | **PASS** — **13/13 checks passed** (version parity `2.9.0`, positive `versionCode 25`, canonical `com.nexus.filemanager`, strict YAML 1.2 parse of all 3 workflows, Preview Pre-Release secret isolation, fail-closed Gradle & workflow guards, zero embedded keys/keystores) |
| **Production Web Build** | `npm run build` (`vite build`) | `0` | **PASS** — Built `dist/` cleanly (`1942` modules transformed in `15.22s`) |
| **Capacitor Android Sync** | `npx cap sync android` | `0` | **PASS** — Synced `dist/` + 4 Android Capacitor plugins (`@capacitor/app`, `@capacitor/filesystem`, `@capacitor/share`, `@capacitor/status-bar`) |
| **Android JVM Tests, Lint & Debug APK** | `ANDROID_HOME=/opt/android/sdk sh android/gradlew -p android testDebugUnitTest lintDebug assembleDebug --no-daemon` | `0` | **PASS** — **35/35 Android JVM unit tests passed**; `lintDebug` **0 errors, 11 advisory template resource warnings**; built `android/app/build/outputs/apk/debug/app-debug.apk` (**8.2 MB**, SHA-256 `8e15241e26c040e883547c7e797200fa476d02dd7a0194960dea3aaec6009fa0`) |
| **Debug APK Manifest/Metadata Check** | `/opt/android/sdk/build-tools/34.0.0/aapt2 dump badging android/app/build/outputs/apk/debug/app-debug.apk` | `0` | **PASS** — `package: name='com.nexus.filemanager' versionCode='25' versionName='2.9.0'`, `sdkVersion:'23'`, `targetSdkVersion:'35'` |

### 2. Verification Environment Separation (Strict Honesty)
- **Host / CI Verification (`VERIFIED`)**: `npm run lint`, `npm test` (229/229), `npx eslint firestore.rules`, `npm audit --omit=dev` (0 vulnerabilities), `npm run release:dry-run` (13/13), `npm run build`, `npx cap sync android`, `:app:testDebugUnitTest` (35/35), `:app:lintDebug` (0 errors, 11 template advisories), `:app:assembleDebug` (`app-debug.apk`), and `aapt2 dump badging`.
- **Android Emulator (`NOT EXECUTED`)**: No Android emulator is installed or running in this Linux container.
- **Physical Android Device (`NOT EXECUTED`)**: No physical Android device is attached to this container.
- **Signed Production Release APK (`NOT EXECUTED` / `BLOCKED BY EXTERNAL CONFIGURATION`)**: Production signing secrets (`production-android-release` environment) are absent by design; no Git tag, GitHub Release, push, or deployment was executed from this container.

---

## Historical Verification Record — `v2.8.0` (`versionCode 24`, 2026-12-15)

| Check | Exact Command Executed | Exit Code | Actual Result |
| --- | --- | ---: | --- |
| **TypeScript Strict Type-Check** | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** — 0 TypeScript errors |
| **Full Automated Node/TS Test Suite** | `npm test` | `0` | **PASS** — **228 passed, 0 failed, 0 cancelled, 0 skipped** (3 suites) |
| **Read-Only Release Dry-Run Validator** | `npm run release:dry-run` | `0` | **PASS** — **11/11 checks passed** (`v2.8.0` / `versionCode 24`) |
| **Fail-Closed Unsigned Release Check** | `assembleRelease` without signing env vars | `1` *(expected)* | **PASS (Fail-Closed Verified)** |
| **Android JVM Tests, Lint & Debug APK** | `testDebugUnitTest lintDebug assembleDebug` | `0` | **PASS** — **35/35 Android JVM tests passed**; `lintDebug` **0 errors, 11 warnings**; built `app-debug.apk` (**8.2 MB**, SHA-256 `284381404eb9720853bf81e34c792df634f7cb707ac273223e802dcd4d58d494`) |

---

## Historical Verification Record — Part 6 (`v2.7.0` / `versionCode 23`, 2026-12-15)

| Check | Exact Command Executed | Exit Code | Actual Result |
| --- | --- | ---: | --- |
| **TypeScript Strict Type-Check** | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** — 0 TypeScript errors |
| **Full Automated Node/TS Test Suite** | `npm test` (`tsx --test src/lib/*.test.ts server/lib/*.test.ts firestore.rules.test.ts`) | `0` | **PASS** — **228 passed, 0 failed, 0 cancelled, 0 skipped** (3 suites), including all 5 Part 6 suites in `server/lib/part6Hardening.test.ts` |
| **Firestore Security Rules Lint** | `npx eslint firestore.rules` | `0` | **PASS** — 0 errors, 0 warnings |
| **Production Dependency Audit** | `npm audit --omit=dev` | `0` | **PASS** — **`found 0 vulnerabilities`** |
| **Read-Only Release Dry-Run Validator** | `npm run release:dry-run` | `0` | **PASS** — **11/11 checks passed** (`v2.7.0` / `versionCode 23`) |
| **Android JVM Tests, Lint & Debug APK** | `ANDROID_HOME=/opt/android/sdk sh android/gradlew -p android testDebugUnitTest lintDebug assembleDebug --no-daemon` | `0` | **PASS** — **32/32 Android JVM unit tests passed**; `lintDebug` **0 errors** (41 warnings); built `app-debug.apk` (**8.1 MB**, SHA-256 `3c665f8debb486ff3b6b16cb87d7602c1544f5fac9877b5c0c239a1db29aaac0`) |

---

## Historical Verification Record — Part 5 (`v2.6.0` / `versionCode 22`, 2026-12-15)

| Check | Exact Command Executed | Exit Code | Actual Result |
| --- | --- | ---: | --- |
| **Clean Dependency Install** | `npm ci --no-audit --no-fund` | `0` | **PASS** — Installed 553 packages from synchronized `package-lock.json` (`v2.6.0`) |
| **TypeScript Strict Type-Check** | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** — 0 TypeScript errors |
| **Firestore Security Rules Lint** | `npx eslint firestore.rules` | `0` | **PASS** — 0 errors, 0 warnings |
| **Full Automated Node/TS Test Suite** | `npm test` (`tsx --test src/lib/*.test.ts server/lib/*.test.ts firestore.rules.test.ts`) | `0` | **PASS** — **223 passed, 0 failed, 0 cancelled, 0 skipped** (3 suites) |
| **Production Web Build** | `npm run build` (`vite build`) | `0` | **PASS** — Built `dist/` cleanly (`1942` modules transformed in `22.60s`) |
| **Capacitor Android Sync** | `npx cap sync android` | `0` | **PASS** — Synced `dist/` + 4 Android Capacitor plugins |
| **Android JVM Unit Tests & Debug APK Build** | `sh android/gradlew -p android testDebugUnitTest assembleDebug --no-daemon` | `0` | **PASS** — **30/30 Android JVM unit tests passed**; built `app-debug.apk` (`8.1 MB`, `v2.6.0`, `versionCode 22`) |
| **Production Dependency Audit** | `npm audit --omit=dev` | `0` | **PASS** — **`found 0 vulnerabilities`** |

### 3. Repeatable Physical Android Device Verification Checklist (Part 5 §19 & Part 6 §17)
Execute the following checklist after installing the built APK on Android 11, 13, 14, and 15 physical devices:
1. **Storage & Media Permissions**: Verify Android 13+ granular media permissions (`READ_MEDIA_IMAGES`/`VIDEO`/`AUDIO`), Android 14+ Selected Photos Access partial grants, and All Files Access (`MANAGE_EXTERNAL_STORAGE`) grant + runtime revocation in Android Settings followed by resuming ZManager (confirm Storage Analyzer & Duplicate Finder invalidate stale cache and report accurate `partial` vs `complete` coverage).
2. **Removable Volumes (SD Card & USB OTG)**: Attach a microSD card or USB OTG drive via SAF (`SafStorageManager`), grant persisted tree URI, inspect in Storage Analyzer & Device Info, revoke grant / eject volume mid-operation, and verify graceful cancellation and recovery messaging without crashes.
3. **Large Files, Cancellation & Low Storage**: Run Storage Analyzer, Duplicate Finder (≥64 KB head+tail pre-filter + SHA-256), Similar Images (64-bit dHash), File Compare, and Checksum/Manifest verification on ≥100 MB files; cancel mid-scan and confirm temporary artifacts are cleaned and partial/cancelled states are honestly displayed.
4. **Batch Rename & Verified Undo**: Run Batch Rename with timestamp tokens, custom patterns, and collision preview; externally edit one renamed file; trigger Verified Undo and confirm untouched files revert while the modified file is skipped with an explanation.
5. **EXIF Strip Verification**: Inspect a JPEG containing GPS coordinates in EXIF Viewer, run EXIF Strip, and verify post-strip verification confirms zero remaining EXIF/GPS tags without corrupting the original until confirmed.
6. **APK Studio & System Installer Handoff**: Inspect a local APK on Android; confirm `ApkInspector` reads package info/signing certificates, displays SDK/ABI compatibility against real `DeviceDiagnosticsManager` output, and clicking **Install APK** hands off to Android's system Package Installer confirmation screen (never installs silently) and respects `REQUEST_INSTALL_PACKAGES` / `<queries>` visibility.
7. **Device Diagnostics Privacy & Memory Scope**: Open **Device & System Info** on device; verify whole-device RAM (`ActivityManager`) is clearly separated from App JVM Heap (`Runtime`), whole-volume vs app-accessible storage is clearly labeled, and zero restricted identifiers (IMEI, serial, SIM, MAC, Ad ID) appear.
8. **Network Diagnostics & 3-Mode LAN Share**: Run Network Diagnostics while LAN Share is stopped (confirm it stays inactive and does not auto-start); start LAN Share on Wi-Fi, re-run diagnostics, and confirm session tokens, WebDAV passwords, cookies, and signed URL parameters are `[REDACTED]`. Toggle Airplane Mode / Wi-Fi ↔ Cellular and verify connectivity updates cleanly.
9. **Backup Verifier, Dry-Run Preview & Process-Death Recovery**: Create a backup, verify it (`valid`), preview restore (verify read-only), confirm restore (verify pre-restore snapshot is written), and test process kill / app swipe-away during long operations and restore to confirm clean recovery state on relaunch.
10. **OEM Document Providers**: Test SAF picking and read/write against OEM providers (Google Drive, Samsung My Files, Pixel Files) to confirm persisted URI validation before operations.

---

## Historical Verification Record — Part 1 (`v2.5.0` / `versionCode 21`, 2026-12-14)

| Check | Exact Command Executed | Exit Code | Actual Result |
| --- | --- | ---: | --- |
| **TypeScript Strict Type-Check** | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** — 0 TypeScript errors |
| **Full Automated Test Suite** | `npm test` (`tsx --test src/lib/*.test.ts server/lib/*.test.ts firestore.rules.test.ts`) | `0` | **PASS** — **206 passed, 0 failed, 0 cancelled, 0 skipped** (3 suites), including 12 new Part 1 release-policy tests in `src/lib/releasePolicy.test.ts` |
| **Firestore Security Rules Lint** | `npx eslint firestore.rules` | `0` | **PASS** — 0 errors, 0 warnings |
| **Production Web Build** | `npm run build` (`vite build`) | `0` | **PASS** — Built `dist/` cleanly (`1938` modules transformed) |
| **Capacitor Android Sync** | `npx cap sync android` | `0` | **PASS** — Synced `dist/` + 4 Android Capacitor plugins |
| **Production Dependency Audit** | `npm audit --omit=dev` | `0` | **PASS** — **`found 0 vulnerabilities`** |

---

## Historical Verification Record — `v2.4.0` (`versionCode 19`)

> Historical snapshot from `v2.4.0` Master File 3 verification.

### Executed Verification Commands (`v2.4.0`)

| Check | Exact Command Executed | Exit Code | Actual Result |
| --- | --- | ---: | --- |
| **TypeScript Strict Type-Check** | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** — 0 TypeScript errors |
| **Full Automated Test Suite** | `npm test` (`tsx --test src/lib/*.test.ts server/lib/*.test.ts firestore.rules.test.ts`) | `0` | **PASS** — **185 passed, 0 failed, 0 skipped** (3 suites) |
| **Firestore Security Rules Lint** | `npx eslint firestore.rules` | `0` | **PASS** — 0 errors, 0 warnings |
| **Production Dependency Audit** | `npm audit --omit=dev` | `0` | **PASS** — **`found 0 vulnerabilities`** |
| **Production Web Build** | `npm run build` (`vite build`) | `0` | **PASS** — Built `dist/` cleanly (`1937` modules transformed) |
| **Capacitor Android Sync** | `npx cap sync android` | `0` | **PASS** — Synced `v2.4.0` bundle + 4 plugins into `android/app/src/main/assets/public/` |

## New & Expanded Automated Tests Added in `v2.4.0`
- **`src/lib/pdfStudioEngine.test.ts`** (5 tests): Real `pdf-lib` PDF generation, `parsePageRangeExpression` (ranges, reversed ranges, bounds errors), `inspectPdfBytes` (page count, dimensions, metadata, honest OCR status note), `mergePdfBuffers`, `extractPdfPages`, `rotateAndReorderPdfPages`, and corrupt non-PDF rejection.
- **`server/lib/versionHistoryService.test.ts`** (1 comprehensive lifecycle test): Snapshot creation, SHA-256 deduplication, listing, restore-as-copy, non-destructive in-place restore (verifying pre-restore auto-snapshot of live file), deletion, and path-traversal / invalid-ID rejection.
- **`server/lib/masterFile3Tools.test.ts`** (4 tests): `parseElfHeader` (ELF64 AArch64 + invalid bytes), 6-level `classifyAndroidPermission` (`normal`, `dangerous`, `special`, `signature`, `custom`, `unknown` + static `grantStatusNote`), `analyzeApkBuffer` (DEX class/string pool extraction, ELF `.so` metadata, 3-stage signature trust `cryptographicallyVerified: false`, APK comparison cert fingerprints), and `findSensitiveFiles` (custom patterns, folder exclusions, opt-in local PEM content scan vs default filename-only).
- **`server/lib/lanShareService.test.ts`** (expanded): Verified opt-in Two-Way Receive (`allowUpload: true`) enforces token authentication (`401`), saves uploads inside the shared subfolder (`201`), never overwrites existing files (auto-renames collisions), rejects path-traversal filenames (`400`), tracks `uploadsCount` and `connectedPeers`, while default read-only mode (`allowUpload: false`) continues returning `405`.
- **`src/lib/toolsEngines.test.ts`** (expanded): Verified `pdf` category (5 tools), `file_version_history`, `limited_support` availability state, `statusFilter`, and dynamic `TOOL_REGISTRY` counts (`76` tools).
- **`android/app/src/test/java/com/nexus/filemanager/BiometricVaultManagerTest.java`**: Added JUnit tests for `BiometricVaultManager` (scheduled for Android CI / Gradle JVM execution).

## Live Runtime & Headless Browser Verification (`http://localhost:3000`)
- `GET http://localhost:3000/api/health` → `200 OK` (`{"ok":true,"version":"2.4.0"}`).
- Verified in headless Chromium (`playwright-cli --browser=chromium`, 1440×900):
  - **Tools Hub**: Displays dynamic `76 Tools` badge, 9 category shortcuts (`Files`–`PDF`), `13 Tools >` for File Management, `Limited` badge on `APK Signature`, and `APK` badge on `App Manager`.
  - **PDF Studio**: All 5 tabs (`Inspect & Text Check`, `Merge PDFs`, `Split & Extract`, `Rotate & Reorder`, `Export to Images`) render cleanly with workspace & device file pickers.
  - **Secure File Vault**: Session Auto-Lock selector, `Lock Vault Now` button, No Backdoor warning, and honest `Biometric & AndroidKeyStore Status` card render cleanly.
  - **LAN Sharing & QR**: Read-Only default, Unencrypted HTTP warning, `Enable Two-Way Receive (Opt-in)` checkbox, and `SFTP / WebDAV / SMB Status` tab render cleanly.
  - **Storage Analyzer**: Interactive `Visual Storage Treemap`, `File Age Breakdown`, and `Empty Folders` render cleanly.
  - Browser console: **0 errors, 0 warnings**.

## Unexecuted Checks (Environment Constraint)
- `./gradlew testDebugUnitTest assembleDebug` / `assembleRelease` and physical Android device QA were **not** executed in this Linux workspace container because JDK, Gradle, and Android SDK are not installed here. The `v2.4.0` web bundle is synced into `android/app/src/main/assets/public/` and ready for GitHub Actions CI (`.github/workflows/ci.yml` / `.github/workflows/android-apk-release.yml`) or local Android Studio compilation.
