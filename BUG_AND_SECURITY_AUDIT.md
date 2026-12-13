# Bug & Security Audit Report

> Conducted via direct code inspection, automated security integration testing (`server/lib/securityHardening.test.ts`), static & bridge unit testing (`src/lib/apkReleaseConfig.test.ts`, `src/lib/spreadsheetWorkbook.test.ts`, `src/lib/androidNativeFeatures.test.ts`), `npm audit --omit=dev`, and live browser verification on `http://localhost:3000`.
>
> **Release:** `v1.4.0` (`versionCode 11`)

---

## 1. Security Vulnerabilities — Remediation Status

| ID | Severity | Location | Finding | Status (v1.4.0) | Verification Evidence |
|---|---|---|---|---|---|
| **SEC-01** | **CRITICAL** | `server.ts`, `server/lib/authMiddleware.ts` | **Unauthenticated Destructive & Privileged API** | **IMPLEMENTED AND TESTED** | HMAC-SHA256 signed session tokens, constant-time `ADMIN_PASSCODE`, Firebase RS256 ID token verification, token revocation, `requireAuth`, `requireAdmin`, sliding-window rate limiters (`429` + `Retry-After`). Verified in `securityHardening.test.ts` and live `401` PoC. |
| **SEC-02** | **CRITICAL** | `android/app/src/main/java/com/nexus/filemanager/MainActivity.java` | **Unrestricted Native JavaScript Bridge** | **IMPLEMENTED, NOT DEVICE-TESTED** | `isTrustedWebViewOrigin()` guards every `@JavascriptInterface` (including new WorkManager & MediaStore methods), hardened WebView flags, canonical approved-root enforcement. Statically verified by `apkReleaseConfig.test.ts`. |
| **SEC-03** | **CRITICAL** | `android/app/src/main/res/xml/file_paths.xml` | **Global Filesystem FileProvider Exposure** | **IMPLEMENTED, NOT DEVICE-TESTED** | Removed `<root-path>`; narrowly scoped FileProvider paths with temporary URI read grants. Verified by `apkReleaseConfig.test.ts`. |
| **SEC-04** | **HIGH** | `server/lib/archiveService.ts`, `package.json` | **Decompression Bomb & Vulnerable `tar <=8.0.1` Advisories** | **IMPLEMENTED AND TESTED** | Upgraded `tar` to `8.1.8` (plus `"tar": "$tar"` override), enabled `strict: true` on `tar.t`/`tar.x`, streaming decompression guard, `AbortSignal` cancellation, ZIP Slip & symlink rejection, and isolated staging rollback leaving zero partial files. Verified by `securityHardening.test.ts` and `npm audit --omit=dev` (0 advisories). |
| **SEC-05** | **HIGH** | `package.json`, `src/lib/spreadsheetWorkbook.ts`, `OfficeDocumentEditors.tsx`, `AppBuilderView.tsx` | **Unmaintained Vulnerable `xlsx` Dependency (Prototype Pollution / ReDoS)** | **IMPLEMENTED AND TESTED** | Completely removed `xlsx` from `package.json` & `package-lock.json`; migrated all `.xlsx`/`.csv`/`.tsv` parsing and writing to `exceljs@4.4.0` with workbook byte/sheet/row/column bounds and patched transitive overrides (`unzipper@^0.12.5`, `glob@^14.0.9`, `uuid@^11.1.1`). Verified by `spreadsheetWorkbook.test.ts` and `npm audit --omit=dev` (0 advisories). |
| **SEC-06** | **HIGH** | `server/lib/security.ts`, `server/lib/cloudAndBackupService.ts`, `BackgroundSyncWorker.java` | **WebDAV & Background Sync SSRF / DNS Rebinding** | **IMPLEMENTED AND TESTED** | Async DNS-resolved `safeOutboundFetch` blocking loopback, metadata, link-local, RFC1918, IPv6, and `::ffff:` mapped addresses across manual redirects; mirrored HTTPS + InetAddress SSRF checks in `BackgroundSyncWorker.java`. Verified in `securityHardening.test.ts` and `androidNativeFeatures.test.ts`. |
| **SEC-07** | **HIGH** | `server.ts` | **Upload Memory Exhaustion DoS** | **IMPLEMENTED AND TESTED** | Streaming `multer.diskStorage` with per-file/total/count limits, `fs.statfs` quota enforcement, filename sanitization, and `finally` temp cleanup. |
| **SEC-08** | **HIGH** | `.github/workflows/android-apk-release.yml`, `android/app/build.gradle` | **Ephemeral Release Signing Key Fallback** | **IMPLEMENTED AND TESTED** (Config) | Split PR/debug vs. tag-only fail-fast signed release pipeline, removed debug signing fallback for release, added `apksigner verify` and `SHA256SUMS.txt`. |
| **SEC-09** | **MEDIUM** | `android/app/src/main/AndroidManifest.xml`, `network_security_config.xml` | **Insecure Manifest Defaults** | **IMPLEMENTED, NOT DEVICE-TESTED** | `allowBackup="false"`, global cleartext disabled, `@xml/network_security_config`, `<queries>`, `READ_MEDIA_VISUAL_USER_SELECTED`. |
| **SEC-10** | **MEDIUM** | `server/lib/storageService.ts`, `server/lib/cloudAndBackupService.ts`, `src/types/fileManager.ts`, `src/components/CloudStorageView.tsx` | **Obsolete `cloud_sandbox` & `DEV_CLOUD_ROOT` Dead Code** | **IMPLEMENTED AND TESTED** | Removed `DEV_CLOUD_ROOT`, `dev_cloud` folder initialization, `cloud_sandbox` provider union types, and obsolete filters while keeping explicit runtime rejection of raw `cloud_sandbox` requests in both dev and prod. Verified in `securityHardening.test.ts`. |

---

## 2. Third-Party Dependency Audit (`npm audit --omit=dev`)

Executed directly against `package-lock.json` after upgrading `tar` to `8.1.8`, replacing `xlsx` with `exceljs@4.4.0`, and pinning patched transitive overrides (`tar`, `unzipper@^0.12.5`, `glob@^14.0.9`, `uuid@^11.1.1`):

- **Critical:** `0`
- **High:** `0`
- **Moderate:** `0`
- **Low:** `0`
- **Total:** **`found 0 vulnerabilities`**

---

## 3. Functional Bugs — Resolution Status

| ID | Severity | Location | Bug Description | Status (v1.4.0) |
|---|---|---|---|---|
| **BUG-01** | **HIGH** | Root / `package-lock.json` | Missing/stale `package-lock.json` broke reproducible CI installs. | **IMPLEMENTED AND TESTED** (synced for v1.4.0) |
| **BUG-02** | **HIGH** | `src/lib/api.ts`, `src/App.tsx` | Web frontend silently fell back to mock `localStorage` when local backend was stopped. | **IMPLEMENTED AND TESTED** (displays `BackendConnectionError` + Retry) |
| **BUG-03** | **HIGH** | `src/App.tsx` | SD Card / USB OTG always rendered `UnavailableRemovableStorageView` even when mounted. | **IMPLEMENTED AND TESTED** |
| **BUG-04** | **MEDIUM** | `server/lib/storageService.ts`, `src/components/CloudStorageView.tsx` | Obsolete `cloud_sandbox` / `DEV_CLOUD_ROOT` code remained after v1.3.1 cleanup. | **IMPLEMENTED AND TESTED** (removed cleanly; `standaloneStorage.ts` preserved) |
| **BUG-05** | **MEDIUM** | `MainActivity.java`, `BackgroundSyncWorker.java`, `SyncWorkScheduler.java`, `MediaStoreIndexer.java` | Native Android WorkManager background sync and MediaStore indexing were missing. | **IMPLEMENTED, NOT DEVICE-TESTED** |
| **BUG-06** | **LOW** | `src/components/SettingsView.tsx`, docs | Version strings and docs lagged behind releases. | **IMPLEMENTED AND TESTED** (synchronized to `v1.4.0` / `versionCode 11`) |
