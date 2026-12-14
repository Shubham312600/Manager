# Test & Verification Report — ZManager

## Current Verification — 2026-12-14 (`v2.5.0` / `versionCode 21`, Part 1: Release Safety & Repository Protection)

> All results below reflect exact commands directly executed in `/app/applet` after Part 1 implementation changes. No results are fabricated or inferred.

### Executed Verification Commands

| Check | Exact Command Executed | Exit Code | Actual Result |
| --- | --- | ---: | --- |
| **TypeScript Strict Type-Check** | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** — 0 TypeScript errors |
| **Full Automated Test Suite** | `npm test` (`tsx --test src/lib/*.test.ts server/lib/*.test.ts firestore.rules.test.ts`) | `0` | **PASS** — **206 passed, 0 failed, 0 cancelled, 0 skipped** (3 suites), including 12 new Part 1 release-policy tests in `src/lib/releasePolicy.test.ts` and updated workflow/Gradle checks in `src/lib/apkReleaseConfig.test.ts` |
| **Firestore Security Rules Lint** | `npx eslint firestore.rules` | `0` | **PASS** — 0 errors, 0 warnings |
| **Production Web Build** | `npm run build` (`vite build`) | `0` | **PASS** — Built `dist/` cleanly (`1938` modules transformed) |
| **Capacitor Android Sync** | `npx cap sync android` | `0` | **PASS** — Synced `dist/` + 4 Android Capacitor plugins (`@capacitor/app`, `@capacitor/filesystem`, `@capacitor/share`, `@capacitor/status-bar`) |
| **Production Dependency Audit** | `npm audit --omit=dev` | `0` | **PASS** — **`found 0 vulnerabilities`** |

### Not Run (Environment Constraints)
- `npm ci` — Skipped destructive reinstall inside active container (`node_modules` already synchronized with `package-lock.json`); enforced in `.github/workflows/ci.yml` and `.github/workflows/android-apk-release.yml`.
- `./gradlew testDebugUnitTest`, `./gradlew assembleDebug`, `./gradlew assembleRelease` (fail-closed check and signed build), `apksigner verify --verbose --print-certs`, and `aapt2 dump badging` — **Not run** because JDK (`java`), Gradle runtime, and Android SDK (`ANDROID_HOME`) are not installed in this Linux container (`BLOCKED BY EXTERNAL CONFIGURATION`).
- Android Emulator & Physical Device QA — **Not run** because no emulator or physical Android device is attached to this container.
- Live GitHub Releases / Branch Protection / Secrets inspection — **Not run** because `.git` metadata and `gh` CLI are absent in this container (`MANUAL ACTION REQUIRED`).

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
