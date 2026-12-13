# Test & Verification Report — ZManager v1.4.0 (`versionCode 11`)

> All results below reflect commands and browser checks directly executed in this workspace after all `v1.4.0` edits were completed. No results are fabricated or inferred.

---

## 1. Automated Build, Type Check, Audit & Unit/Integration Tests

| Check | Command / Tool | Result | Details |
|---|---|---|---|
| **TypeScript Type Check** | `lint_applet` (`tsc --noEmit`) | **PASS** | 0 errors across frontend, server, and test suites. |
| **Production Web Build** | `compile_applet` (`vite build`) | **PASS** | Clean production bundle generated (`dist/`), bundling `exceljs` browser build cleanly. |
| **Automated Test Suite** | `npm test` (`node:test`) | **PASS (98 / 98)** | 98 tests executed, 98 passed, 0 failed. |
| **Dependency Security Audit** | `npm audit --omit=dev` | **PASS (0 vulnerabilities)** | 0 critical, 0 high, 0 moderate, 0 low (`xlsx` removed, `tar@8.1.8`, patched transitive overrides). |

### Test Coverage Breakdown (`npm test` — 98 Tests)

- **`src/lib/spreadsheetWorkbook.test.ts` (New in v1.4.0 — 4 tests)**:
  - Multi-sheet `.xlsx` round-trip via `exceljs@4.4.0` preserving sheet names, strings, numbers, booleans, and formulas (`=SUM(...)`).
  - `createStarterXlsxBytes` valid workbook generation.
  - RFC-4180 `.csv` and `.tsv` parsing/export preserving quoted commas, escaped quotes, and evaluated formula outputs.
  - Safe rejection of malformed `.xlsx`, oversized workbooks, and unsupported legacy binary formats (`.xls`, `.xlsb`, `.ods`), plus worksheet name sanitization.
- **`src/lib/androidNativeFeatures.test.ts` (New in v1.4.0 — 4 tests)**:
  - WorkManager config validation: rejects unavailable cloud providers (`cloud_gdrive`), non-HTTPS WebDAV, loopback/metadata SSRF URLs, and clamps intervals `< 15m` to `15m`.
  - WorkManager bridge contract: honest unavailable error on web browser; scheduling, unique work deduplication, immediate run, status listing, and cancellation on simulated `NexusNative` bridge.
  - MediaStore bridge contract: permission states (`granted`, `partial`, `denied`), pagination (`hasMore`, `offset`), URI deduplication, and `StorageItem` mapping.
  - Native `standaloneStorage.ts` regression guard confirming Capacitor offline storage remains intact with zero `cloud_sandbox` references.
- **`server/lib/securityHardening.test.ts` (Expanded in v1.4.0 — 7 tests)**:
  - Unauthenticated `/api/*` → `401 Unauthorized`; RBAC non-admin → `403 Forbidden`; `ADMIN_PASSCODE` enforcement; logout token revocation; sliding-window `429` + `Retry-After`.
  - SSRF protection blocking loopback, metadata, IPv4-mapped IPv6, DNS rebinding, and malicious 3xx redirects.
  - Complete `cloud_sandbox` & `DEV_CLOUD_ROOT` removal check (`dev_cloud` never created, rejected in both `development` and `production`).
  - Streaming ZIP/GZIP bomb, ZIP Slip, symlink, and `AbortSignal` cancellation tests.
  - **New TAR / TAR.GZ security & rollback suite (`tar@8.1.8`)**: valid TAR/TAR.GZ create → list → integrity → extract round-trip; corrupt/malformed TAR rejection; crafted `../../escaped_tar.txt` traversal rejection with zero partial files; crafted symlink TAR rejection with zero partial files; oversized TAR.GZ bomb rejection with zero partial files; `AbortSignal` cancellation.
  - **New WebDAV CRUD test**: verifies authenticated `PROPFIND`, `MKCOL`, `PUT`, and `DELETE` over validated public HTTPS via `safeOutboundFetch`.
- **`src/lib/apkReleaseConfig.test.ts` (Updated for v1.4.0)**:
  - Validates `package.json` & `package-lock.json` (`1.4.0`), `exceljs` present, `xlsx` absent, `tar >= 8.1.8`, `android/app/build.gradle` (`versionCode 11`, `versionName "1.4.0"`, `work-runtime`, `work-testing`), `android/variables.gradle`, `AndroidManifest.xml` (`READ_MEDIA_VISUAL_USER_SELECTED`), `BackgroundSyncWorker.java`, `SyncWorkScheduler.java`, `MediaStoreIndexer.java`, `WorkManagerAndMediaStoreTest.java`, `MainActivity.java` bridge methods, and fail-fast CI workflow rules.
- **All Existing Suites** (`runtimeConfig.test.ts`, `appAssociationEngine.test.ts`, `manualOrdering.test.ts`, `fileCapabilityRegistry.test.ts`, `standaloneStorage.test.ts`, `server/lib/security.test.ts`, `firestore.rules.test.ts`, etc.): All passing with zero regressions.

---

## 2. Live Runtime & Browser Verification (`http://localhost:3000`)

- `GET http://localhost:3000/api/health` → `200 OK` (`{"ok":true,"version":"1.4.0"}`)
- Unauthenticated `GET http://localhost:3000/api/files?providerId=local_internal` → `401 Unauthorized`
- Headless Chromium (`playwright-cli`) live verification across Home, Cloud Storage (including Android Background Sync / WorkManager card and clean WebDAV/Provider catalog with zero `cloud_sandbox`), and Settings (`v1.4.0`): `0 console errors`, `0 page errors`.

---

## 3. Verification Not Executed (Environment Constraints)

- **Android Gradle APK Build (`./gradlew assembleDebug` / `assembleRelease`), Android JUnit (`./gradlew testDebugUnitTest`), & On-Device Android Testing**: Not executed locally because this container does not have a JDK (`java`/`javac`), Gradle, or Android SDK (`ANDROID_HOME`). Execute via GitHub Actions `.github/workflows/android-apk-release.yml` or local Android Studio.
- **Git Commit / Tag Verification**: Not executed because `.git` is not initialized in this workspace container.
