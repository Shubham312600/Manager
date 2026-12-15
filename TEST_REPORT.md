# Test & Verification Report — ZManager

## Current Verification — 2026-12-15 (`v2.6.0` / `versionCode 22`, Part 5: Advanced Tools, Utilities & Power-User Features)

> All results below reflect exact commands directly executed in `/app/applet` after Part 5 implementation changes. Host/CI verification is strictly separated from unexecuted Android emulator and physical-device verification.

### 1. Executed Host / CI Verification Commands

| Check | Exact Command Executed | Exit Code | Actual Result |
| --- | --- | ---: | --- |
| **Clean Dependency Install** | `npm ci --no-audit --no-fund` | `0` | **PASS** — Installed 553 packages from synchronized `package-lock.json` (`v2.6.0`) |
| **TypeScript Strict Type-Check** | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** — 0 TypeScript errors |
| **Firestore Security Rules Lint** | `npx eslint firestore.rules` | `0` | **PASS** — 0 errors, 0 warnings |
| **Full Automated Node/TS Test Suite** | `npm test` (`tsx --test src/lib/*.test.ts server/lib/*.test.ts firestore.rules.test.ts`) | `0` | **PASS** — **223 passed, 0 failed, 0 cancelled, 0 skipped** (3 suites), including 8 new client/registry tests in `src/lib/part5EnginesAndRegistry.test.ts` and 9 new backend/backup/diagnostics/APK tests in `server/lib/part5ToolsAndBackup.test.ts` |
| **Production Web Build** | `npm run build` (`vite build`) | `0` | **PASS** — Built `dist/` cleanly (`1942` modules transformed in `22.60s`) |
| **Capacitor Android Sync** | `npx cap sync android` | `0` | **PASS** — Synced `dist/` + 4 Android Capacitor plugins (`@capacitor/app`, `@capacitor/filesystem`, `@capacitor/share`, `@capacitor/status-bar`) |
| **Android JVM Unit Tests & Debug APK Build** | `sh android/gradlew -p android testDebugUnitTest assembleDebug --no-daemon` | `0` | **PASS** — **30/30 Android JVM unit tests passed** across 7 suites (`ExampleUnitTest`: 1, `BiometricVaultManagerTest`: 3, `LanShareServerSecurityTest`: 6, `OriginValidatorTest`: 7, `Part5DiagnosticsAndApkTest`: 5, `SafStorageManagerTest`: 4, `WorkManagerAndMediaStoreTest`: 4); built `android/app/build/outputs/apk/debug/app-debug.apk` (`8.1 MB`, `versionName 2.6.0`, `versionCode 22`) |
| **Production Dependency Audit** | `npm audit --omit=dev` | `0` | **PASS** — **`found 0 vulnerabilities`** |

### 2. Android Verification Breakdown (Strict Separation)
- **Host / CI JVM & Debug Build (`VERIFIED`)**: `npx cap sync android`, `:app:testDebugUnitTest` (30/30 passed), `:app:assembleDebug` (`app-debug.apk` assembled cleanly), and static API 23 compatibility checks in `src/lib/apkReleaseConfig.test.ts`.
- **Android Emulator (`NOT EXECUTED`)**: No Android emulator is installed or running in this container.
- **Physical Android Device (`NOT EXECUTED`)**: No physical Android device is attached to this container.
- **Signed Release APK & `apksigner` / `aapt2` (`NOT EXECUTED`)**: Production signing secrets are intentionally excluded from this workspace (`BLOCKED BY EXTERNAL CONFIGURATION`).

### 3. Repeatable Physical Android Device Verification Checklist (Part 5 §19)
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
