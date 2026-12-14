# Manager Android File Manager — Implementation Audit

## Current Audit Update — 2026-12-14 (`v2.5.0` / `versionCode 21`, Part 1: Release Safety & Repository Protection)

| # | Part 1 Requirement | Current Status | Evidence & Notes |
| --- | --- | --- | --- |
| P1-1 | **CI vs. Production Release Separation** | `CI VERIFIED` | `.github/workflows/ci.yml` runs on PRs/dev pushes with `contents: read` and uploads only labeled CI debug artifacts; `.github/workflows/android-apk-release.yml` runs only on SemVer `v*` tags or guarded `workflow_dispatch` (`confirm_production_release == 'RELEASE'`). Removed `push.branches: [main, master]` trigger and all Debug APK release fallback paths. |
| P1-2 | **Fail-Closed Production Signing & Gradle Isolation** | `IMPLEMENTED` | `android/app/build.gradle` requires all 4 production signing env vars and fails closed via `GradleException` on release tasks when missing; debug signing remains isolated. `android-apk-release.yml` decodes keystore to `${RUNNER_TEMP}` (`umask 077`, `chmod 600`, `trap` + `if: always()` cleanup) and validates keystore via `keytool`. |
| P1-3 | **Mandatory Certificate SHA-256 & Manifest Verification** | `IMPLEMENTED` | Requires `ANDROID_SIGNING_CERT_SHA256`; checks `apksigner verify --verbose --print-certs`, rejects `CN=Android Debug`, enforces exact `app-release.apk` path (no wildcards), checks `aapt2 dump badging` (`applicationId`, `versionName`, `versionCode`, `debuggable=false`), and rejects duplicate published tags and `versionCode` rollbacks. |
| P1-4 | **Least-Privilege Permissions & Protected Environment** | `CI VERIFIED` | Workflow-level `contents: read`; `build-and-verify-release` job (`contents: read`); `publish-production-release` job (`contents: write`, zero signing secrets, re-verifies `SHA256SUMS.txt`), scoped to `environment: production-android-release`. |
| P1-5 | **Release Regression Test Suite (12 Scenarios)** | `CI VERIFIED` | `src/lib/releasePolicy.ts` + `src/lib/releasePolicy.test.ts` + updated `src/lib/apkReleaseConfig.test.ts` cover all 12 Part 1 Section 11 scenarios. |
| P1-6 | **GitHub `main` Branch Protection, `v*` Tag Ruleset & Production Secrets** | `MANUAL ACTION REQUIRED` / `BLOCKED BY EXTERNAL CONFIGURATION` | GitHub settings and secrets are inaccessible from this workspace container; exact GitHub UI steps documented in `README.md`. |
| P1-7 | **Android Gradle Compilation & Device QA** | `BLOCKED BY EXTERNAL CONFIGURATION` | Container has Node.js 22 only (no JDK/Android SDK/emulator/device); must run in GitHub Actions or local Android Studio. |

---

## Historical Audit Record — `v2.2.0` (`versionCode 16`)

> Audited against the Manager Master Specifications including **Master File 1: Security, Native Android Hardening, Reliability, Documentation & Release Engineering**, verified directly against workspace source files (`android/*`, `server.ts`, `server/lib/*`, `src/*`, `.github/workflows/*`, `firestore.rules`).
>
> - **Previous audited release:** `v2.1.0` (`versionCode 15`)
> - **Historical audited release:** `v2.2.0` (`versionCode 16`)

### Feature & Hardening Audit Matrix (`v2.2.0`)

| # | Area / Requirement | Verified Status (`v2.2.0`) | Evidence & Notes |
|---|---|---|---|
| 1 | **Core Local File Operations & Dual-Pane Explorer** | **IMPLEMENTED AND TESTED** | Real filesystem CRUD in `server/lib/storageService.ts` + `src/lib/standaloneStorage.ts`, root-delete/rename protection, conflict policies, manual ordering in SQLite, zero silent web mock fallback. |
| 2 | **File Upload Pipeline & Quota Enforcement** | **IMPLEMENTED AND TESTED** | Streaming `multer.diskStorage`, per-file/total/count caps, `fs.statfs` quota checks, sanitized filenames, auth + upload rate limiter, guaranteed `finally` temp cleanup. |
| 3 | **Built-in Viewers, Office (`exceljs`), PDF (`pdfjs-dist`/`pdf-lib`) & 70-Tool Hub** | **IMPLEMENTED AND TESTED** | Vulnerable `xlsx` removed; `exceljs@4.4.0`, `pdfjs-dist`, `pdf-lib`, 70 registered tools across 8 workspaces, pure client engines + on-device Android engines. |
| 4 | **Archive Support — ZIP / TAR / TAR.GZ / GZIP** | **IMPLEMENTED AND TESTED** | `tar@8.1.8` (`strict: true`), streaming decompression-bomb guard, `AbortSignal` cancellation, ZIP Slip & symlink rejection, isolated staging rollback. |
| 5 | **Archive Support — 7Z / RAR / BZIP2 / XZ** | **BLOCKED (CODECS)** | Native codecs/WASM decoders not bundled; honestly exposed via `GET /api/archives/capabilities` and Archive UI. |
| 6 | **Backend Auth, RBAC, Rate Limiting & SSRF Guard** | **IMPLEMENTED AND TESTED** | HMAC-SHA256 session tokens, constant-time `ADMIN_PASSCODE`, Firebase RS256 verification, revocation, `requireAuth`/`requireAdmin`, per-IP sliding-window rate limits, DNS-resolved `safeOutboundFetch`. |
| 7 | **Native WebView Origin Validation & Navigation Guard** | **IMPLEMENTED, NOT DEVICE-TESTED** | `OriginValidator.java` strict `(scheme, host, port)` tuple check (prod vs debug separated); `OriginGuardingWebViewClient`; `MIXED_CONTENT_NEVER_ALLOW`; every `@JavascriptInterface` method gated; release `network_security_config.xml` has zero cleartext exceptions; debug loopback isolated to `src/debug/res/xml/network_security_config.xml`. |
| 8 | **Android Keystore Credential Vault & WebDAV HTTP Opt-In** | **IMPLEMENTED AND TESTED** (TS/Contract) / **NOT DEVICE-TESTED** (Android Hardware) | `SecureCredentialStore.java` (`AndroidKeyStore` AES-256-GCM + AAD, `REAUTH_REQUIRED` on invalidation); browser-only secrets strictly in memory; HTTPS default for WebDAV; explicit `allowInsecureHttp` opt-in & amber warning banner; silent HTTPS→HTTP downgrade blocked. |
| 9 | **Hardened LAN HTTP Share (Native Java + Node Backend)** | **IMPLEMENTED AND TESTED** (Node Live HTTP) / **NOT DEVICE-TESTED** (Android Java) | Explicit subfolder required (root blocked), direct RFC1918 Wi-Fi/Ethernet bind (no `0.0.0.0`/cellular/VPN/link-local), bounded concurrency (`503`), `414`/`431`/`405`/`429`/`413`, 15m idle expiry, paginated HTML (`100/page`), symlink filter, immediate teardown on stop/`onDestroy`, persistent active-share banner across UI. |
| 10 | **Native Bridge, SAF, External Open & Error Sanitization** | **IMPLEMENTED, NOT DEVICE-TESTED** | SAF write-grant checks (`isPersistedSafContentUri(uri, requireWrite)`), `MAX_SAF_ITEMS = 5000`, regex package/activity validation, non-overwriting `FileProvider` `content://` staging, sanitized error JSON across `MainActivity`, `ApkInspector`, `InstalledAppsManager`, `BackgroundSyncWorker`. |
| 11 | **Obsolete `cloud_sandbox` Removal & Firestore Rules** | **IMPLEMENTED, TESTED & DEPLOYED** | Removed `cloud_sandbox` from `firestore.rules`, `firebase-blueprint.json`, runtime providers; `npx eslint firestore.rules` clean; rules deployed via `DeployRules`; legacy records safely flagged as `legacy_unsupported`. |
| 12 | **Storage Permission Lifecycle & Settings → Storage Access UI** | **IMPLEMENTED AND TESTED** (Unit/Browser) / **NOT DEVICE-TESTED** (Android OS) | `StoragePermissionManager` with denial cooldown, cache invalidation on resume/SAF/error, revoked SAF detection, SD/USB disconnect recovery, honest root labeling (`App-Private Storage (Scoped)` vs `Shared Internal Storage`), no automatic file migration, dedicated **Settings → Storage Access** tab. |
| 13 | **Android WorkManager Sync, MediaStore & Installed Apps** | **IMPLEMENTED, NOT DEVICE-TESTED** | `BackgroundSyncWorker.java` (UA `2.2.0`), `SyncWorkScheduler.java`, `MediaStoreIndexer.java`, `InstalledAppsManager.java`, `ApkInspector.java`. |
| 14 | **CI Verification vs. Fail-Closed Signed Release Pipeline** | **IMPLEMENTED AND TESTED** (Config) | Split `.github/workflows/ci.yml` (PR/push checks + debug artifact only) and `.github/workflows/android-apk-release.yml` (tag/dispatch only, removed `publish-branch-release`, fail-closed signing secrets, `apksigner verify`, `SHA256SUMS.txt`, cross-file version gate). |
| 15 | **Android APK Compilation & Physical Device QA** | **DEFERRED / BLOCKED IN CONTAINER** | APK build intentionally skipped per user request (`don't build the apk as there are two more files to be sent then build the app`); container also lacks JDK/Gradle/Android SDK. |
