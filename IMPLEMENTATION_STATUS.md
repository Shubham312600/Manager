# Implementation Status — ZManager

## Current Status — 2026-12-14 (`v2.5.0` / `versionCode 21`, Part 1: Release Safety & Repository Foundation)

Status vocabulary: `IMPLEMENTED`, `CI VERIFIED`, `EMULATOR VERIFIED`, `PHYSICAL DEVICE VERIFIED`, `PARTIALLY IMPLEMENTED`, `MANUAL ACTION REQUIRED`, `BLOCKED BY EXTERNAL CONFIGURATION`, `NOT IMPLEMENTED`.

| Area | Status | Evidence & Notes |
| --- | --- | --- |
| **CI vs. Stable Production Release Separation** | `CI VERIFIED` | `.github/workflows/ci.yml` (`contents: read`, PR + dev branch push, debug artifact only) strictly separated from `.github/workflows/android-apk-release.yml` (SemVer `v*` tag or guarded `workflow_dispatch` with `RELEASE` confirmation only; no branch push triggers; no debug APK fallback). Verified by `src/lib/releasePolicy.test.ts` & `src/lib/apkReleaseConfig.test.ts`. |
| **Fail-Closed Android Gradle Release Signing Isolation** | `IMPLEMENTED` | `android/app/build.gradle` requires all 4 production signing env vars (`ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) and fails closed via `GradleException` in `gradle.taskGraph.whenReady` for release tasks; debug signing remains isolated and functional. Requires GitHub Actions/Android SDK runner for Gradle execution. |
| **APK Signature, Certificate SHA-256 & Metadata Verification** | `IMPLEMENTED` | `android-apk-release.yml` validates keystore via `keytool`, requires `ANDROID_SIGNING_CERT_SHA256`, verifies exact `app-release.apk` via `apksigner verify --verbose --print-certs` (rejecting `CN=Android Debug`), verifies `aapt2 dump badging` (`applicationId`, `versionName`, `versionCode`, `debuggable=false`), and generates `SHA256SUMS.txt` + `VERIFICATION_REPORT.txt`. |
| **Two-Job Least-Privilege Release Publication** | `CI VERIFIED` | Workflow-level `contents: read`; `build-and-verify-release` job runs with `contents: read`; only `publish-production-release` job has `contents: write` (with zero signing secret access and checksum re-verification before `softprops/action-gh-release@v2`). |
| **Production Signing Secrets (`production-android-release`)** | `BLOCKED BY EXTERNAL CONFIGURATION` | GitHub Environment secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `ANDROID_SIGNING_CERT_SHA256`) are not accessible from this workspace container; production release workflow safely fails closed until configured by repository owner. |
| **GitHub `main` Branch Protection & `v*` Tag Ruleset** | `MANUAL ACTION REQUIRED` | GitHub API / `gh` CLI not available in container; exact UI setup instructions documented in `README.md`. |
| **Android APK Compilation & Native Runtime QA** | `BLOCKED BY EXTERNAL CONFIGURATION` | Workspace container has Node.js 22 only (no JDK/Android SDK/emulator/physical device); must be executed in GitHub Actions or local Android Studio + physical Android device. |
| **Web Frontend, Node Backend & Firestore Rules Checks** | `CI VERIFIED` | Verified locally via `npm run lint`, `npm test`, `npx eslint firestore.rules`, `npm run build`, and `npm audit --omit=dev` (see `TEST_REPORT.md`). |

### Canonical Version Parity (`2.5.0` / `versionCode 21`)
Authoritative version `2.5.0` (`versionCode 21`, `applicationId "com.nexus.filemanager"`) is consistent across `package.json`, `package-lock.json`, `android/app/build.gradle`, `server.ts`, `src/lib/api.ts`, `CHANGELOG.md`, and `README.md`.

---

## Historical Record — Master Specification Completion Matrix (`v2.4.0` / `versionCode 19`)

| Master Specification | Release | Historical Status | Key Deliverables |
| --- | --- | --- | --- |
| **Master File 1** — Security, Native Android Hardening & Release Engineering | `v2.2.0` / `v2.2.1` | Historical (`IMPLEMENTED` / Web `CI VERIFIED`) | `OriginValidator.java`, `OriginGuardingWebViewClient`, `SecureCredentialStore.java` (`AndroidKeyStore` AES-256-GCM + AAD), WebDAV HTTPS default + explicit HTTP opt-in, hardened `LanShareServer`, `StoragePermissionManager`, release workflow hardening |
| **Master File 2** — Storage, File Operations, Archives, Cloud Providers & Transfer Engine | `v2.3.0` | Historical (`IMPLEMENTED` / Web `CI VERIFIED`) | 7-location capability-aware `storageAdapter.ts`, `SafStorageManager.java` + removable-media `BroadcastReceiver`, 12-state `operationCenter.ts` + verified Download Manager, 8-state `folderSyncEngine.ts`, `7z-wasm` (7Z/BZ2/XZ/TAR.BZ2/TAR.XZ), live SFTP (`ssh2` + SHA-256 host-key pinning), Storage Intelligence |
| **Master File 3** — Tools & Utilities, APK Studio, Security, PDF Studio, Two-Way LAN, Version History & UX | `v2.4.0` (`versionCode 19`) | Historical (`IMPLEMENTED` / Web `CI VERIFIED`) | 76-tool `TOOL_REGISTRY` across 9 categories, ELF `.so` parser, DEX class/string browser, 6-level APK permissions, 3-stage APK signature trust, Auto-Lock Vault + `BiometricVaultManager.java`, upgraded Sensitive File Finder, 5-tool local PDF Studio, opt-in Two-Way LAN Receive, Local File Version History, Visual Storage Treemap |
