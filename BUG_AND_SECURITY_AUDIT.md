# Bug & Security Audit Report — ZManager

## Current Security Audit Update — 2026-12-14 (`v2.5.0` / `versionCode 21`, Part 1: Release Safety & Repository Protection)

| ID | Severity | Location | Finding / Remediation | Current Status | Verification Evidence |
| --- | --- | --- | --- | --- | --- |
| **REL-01** | **CRITICAL** | `.github/workflows/android-apk-release.yml` | Historical `v2.4.1`/`v2.5.0` regression allowed automatic releases on `push.branches: [main, master]` and fell back to publishing `zmanager-<ver>-debug.apk` when signing secrets were missing. **Remediated:** removed branch push triggers and all `assembleDebug` / debug APK fallback paths; enforced fail-closed signing preflight. | `CI VERIFIED` | `src/lib/releasePolicy.test.ts` (#1–#7), `src/lib/apkReleaseConfig.test.ts` |
| **REL-02** | **HIGH** | `.github/workflows/android-apk-release.yml` | Expected certificate SHA-256 verification was optional; wildcard `*.apk` discovery was used; keystore was decoded inside workspace; build and publish shared `contents: write`. **Remediated:** mandatory `ANDROID_SIGNING_CERT_SHA256` check against `keytool` and `apksigner`, exact `app-release.apk` path, `${RUNNER_TEMP}` `chmod 600` + `trap` + `if: always()` cleanup, duplicate-tag & `versionCode` rollback blocking, and two-job permission split (`contents: read` vs `contents: write`) inside `environment: production-android-release`. | `CI VERIFIED` | `src/lib/releasePolicy.test.ts` (#6–#12), workflow YAML inspection |
| **REL-03** | **HIGH** | `android/app/build.gradle`, `.gitignore` | Release `signingConfigs` previously checked only `ANDROID_KEYSTORE_PATH` existence and did not abort release assembly if signing credentials were incomplete. **Remediated:** requires all 4 signing env vars + existing file, isolates `buildTypes.debug`, sets `debuggable false` on release, fails closed via `GradleException` in `gradle.taskGraph.whenReady`, and ignores `*.p12`/`*.pfx` alongside `*.jks`/`*.keystore`. | `IMPLEMENTED` | Static contract assertions in `src/lib/releasePolicy.test.ts`; Gradle execution pending Android CI runner (`BLOCKED BY EXTERNAL CONFIGURATION` in Node-only container) |
| **REL-04** | **HIGH** | GitHub Repository Settings | `main` branch protection, `v*` tag protection ruleset, and `production-android-release` environment secrets cannot be inspected or modified from the container. | `MANUAL ACTION REQUIRED` | Exact manual GitHub UI configuration checklist in `README.md` |

---

## Historical Audit Record — `v2.2.0` (`versionCode 16`)

> Verified via direct code inspection, automated security & reliability tests (`npm test` — 151/151 passing at `v2.2.0`), Firestore rules linting (`npx eslint firestore.rules` — exit 0), dependency audit (`npm audit --omit=dev` — 0 vulnerabilities), and headless Chromium browser checks on `http://localhost:3000`.

### 1. Security Vulnerabilities & Hardening Controls (Cumulative through `v2.2.0`)

| ID | Severity | Location | Finding / Requirement | Status (`v2.2.0`) | Verification Evidence |
|---|---|---|---|---|---|
| **SEC-01** | **CRITICAL** | `server.ts`, `server/lib/authMiddleware.ts` | Unauthenticated API & Missing RBAC / Rate Limits | **FIXED & TESTED** | HMAC-SHA256 session tokens, constant-time `ADMIN_PASSCODE`, Firebase RS256 verification, revocation, `requireAuth`/`requireAdmin`, per-IP sliding-window rate limits (`429` + `Retry-After`). |
| **SEC-02** | **CRITICAL** | `OriginValidator.java`, `MainActivity.java` | Loose WebView Origin Check & Unprotected Bridge / Navigation | **FIXED & TESTED (Static/JUnit); NOT DEVICE-TESTED** | Centralized `OriginValidator` strict `(scheme, host, effectivePort)` tuple matching; strict prod vs `BuildConfig.DEBUG` allowlist split; `OriginGuardingWebViewClient` on Capacitor WebView; `MIXED_CONTENT_NEVER_ALLOW`; every `@JavascriptInterface` method origin-gated. |
| **SEC-03** | **CRITICAL** | `android/app/src/main/res/xml/file_paths.xml`, `MainActivity.java` | Unrestricted FileProvider & Overwriting External Staging | **FIXED (Static); NOT DEVICE-TESTED** | Removed `<root-path>`; `stageBase64ForExternalOpen` writes non-overwriting unique staged files and returns scoped `FileProvider` `content://` URIs. |
| **SEC-04** | **HIGH** | `server/lib/archiveService.ts`, `package.json` | Decompression Bomb & Vulnerable `tar` Advisories | **FIXED & TESTED** | Patched `tar@8.1.8` (`strict: true`), streaming decompression bomb guard, `AbortSignal` cancellation, ZIP Slip & symlink rejection, atomic staging rollback. |
| **SEC-05** | **HIGH** | `package.json`, `src/lib/spreadsheetWorkbook.ts` | Vulnerable `xlsx` Dependency | **FIXED & TESTED** | Removed `xlsx` completely; migrated to `exceljs@4.4.0`; `npm audit --omit=dev` = 0 vulnerabilities. |
| **SEC-06** | **HIGH** | `server/lib/security.ts`, `cloudAndBackupService.ts`, `BackgroundSyncWorker.java` | SSRF / DNS Rebinding on WebDAV & Background Sync | **FIXED & TESTED** | Async DNS-resolved `safeOutboundFetch` blocking private/loopback/metadata/link-local/IPv6-mapped ranges across redirects; mirrored checks in `BackgroundSyncWorker.java`. |
| **SEC-07** | **HIGH** | `server.ts` | Upload Memory Exhaustion DoS | **FIXED & TESTED** | Streaming `multer.diskStorage`, per-file/total/count caps, `fs.statfs` quota checks, guaranteed temp cleanup. |
| **SEC-08** | **HIGH** | `.github/workflows/ci.yml`, `.github/workflows/android-apk-release.yml`, `build.gradle` | Branch-Triggered Releases & Ephemeral Signing Fallbacks | **FIXED & TESTED (Config)** | Removed `publish-branch-release`; separated CI (debug artifact only) from tag-only fail-closed signed releases (`apksigner verify --verbose --print-certs`, `SHA256SUMS.txt`, cross-file version verification). |
| **SEC-09** | **HIGH** | `capacitor.config.ts`, `main/res/xml/network_security_config.xml`, `debug/res/xml/network_security_config.xml` | Cleartext Traffic & Mixed Content in Release Config | **FIXED & TESTED (Static); NOT DEVICE-TESTED** | Production `network_security_config.xml` sets `cleartextTrafficPermitted="false"` with zero cleartext exceptions; dev loopback isolated to `debug/res/xml/network_security_config.xml`; `capacitor.config.ts` defaults to `cleartext: false`, `allowMixedContent: false`, `webContentsDebuggingEnabled: false`. |
| **SEC-10** | **HIGH** | `SecureCredentialStore.java`, `standaloneCloudEngine.ts`, `cloudAndBackupService.ts`, `ConnectedProvidersSection.tsx` | Unencrypted Credential Storage & Silent HTTP WebDAV Downgrade | **FIXED & TESTED (TS/Static); NOT DEVICE-TESTED (Android Keystore)** | Hardware-backed `AndroidKeyStore` AES-256-GCM vault with unique 12-byte IVs and `(providerId, accountId)` AAD; explicit `REAUTH_REQUIRED` on invalidation; browser-only secrets never written to `localStorage`/`sessionStorage`; HTTP WebDAV blocked by default unless user explicitly opts in (`allowInsecureHttp: true`), and silent HTTPS→HTTP downgrade is blocked. |
| **SEC-11** | **HIGH** | `LanShareServer.java`, `server/lib/lanShareService.ts`, `NetworkToolsWorkspace.tsx`, `App.tsx` | Broad `0.0.0.0` Bind, Root Sharing & Unbounded HTTP Parsing on LAN Share | **FIXED & TESTED (Node Live HTTP/Static); NOT DEVICE-TESTED (Java)** | Blocks root/empty sharing; binds directly to private RFC1918 Wi-Fi/Ethernet interface (excludes cellular/VPN/Docker/loopback/link-local); bounded concurrency (`503`); request-line (`2048` → `414`) & header (`32`/`8192` → `431`) limits; `GET`/`HEAD` only (`405`); per-IP token failure throttling (`8/60s` → `429`); 15m idle timeout; paginated HTML (`100/page`); symlink filtering; 512 MB cap (`413`); immediate socket cleanup + persistent active-share Stop banner. |
| **SEC-12** | **MEDIUM** | `MainActivity.java`, `ApkInspector.java`, `InstalledAppsManager.java` | Missing SAF Write-Grant Checks, Loose Package Names & Raw Path Leaks | **FIXED & TESTED (Static); NOT DEVICE-TESTED** | Enforces `isPersistedSafContentUri(uri, requireWrite)`, `MAX_SAF_ITEMS = 5000`, `VALID_PACKAGE_NAME`/`VALID_ACTIVITY_NAME` regex validation, and sanitized structured errors without raw stack/path leakage. |
| **SEC-13** | **MEDIUM** | `firestore.rules`, `firebase-blueprint.json`, `firestoreSyncService.ts` | Obsolete `cloud_sandbox` Allowed in Firestore Rules | **FIXED, TESTED & DEPLOYED** | Removed `cloud_sandbox` from Firestore rules & blueprint; `npx eslint firestore.rules` exit 0; rules deployed; legacy records safely normalized as `legacy_unsupported`. |

---

## 2. Third-Party Dependency Audit (`npm audit --omit=dev`)

- **Command:** `npm audit --omit=dev`
- **Exit Code:** `0`
- **Result:** **`found 0 vulnerabilities`** (0 critical, 0 high, 0 moderate, 0 low)

---

## 3. Reliability Bugs Resolved in `v2.2.0`

| ID | Location | Issue Fixed | Status |
|---|---|---|---|
| **BUG-07** | `src/lib/standaloneStorage.ts`, `src/lib/storagePermissionManager.ts`, `src/App.tsx`, `src/components/SettingsView.tsx` | Cached native storage directory root stayed stale after All Files Access grant/revocation or SAF revoke, and `Directory.Data` was mislabeled as device shared storage. | **FIXED & TESTED** — Added `StoragePermissionManager`, cache invalidation on resume/SAF/error, denial cooldown, revoked SAF detection, SD/USB disconnect recovery, honest `App-Private Storage (Scoped)` labeling, and **Settings → Storage Access** UI. |
| **BUG-08** | `package-lock.json` | Missing `package-lock.json` caused `apkReleaseConfig.test.ts` failure and blocked reproducible `npm ci`. | **FIXED & TESTED** — Generated synchronized `package-lock.json` for `v2.2.0`. |
