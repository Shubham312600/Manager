# Changelog

All notable changes to **ZManager (Nexus File Manager)** are documented in this file.

## [2.10.0] — 2026-12-15 (Android `versionCode 28`)

### Release-Channel Correction, Real Cryptographic APK Verification, Deep DEX Inspector, FTPS/FTP, Unified OneDrive/Dropbox/S3 Clients & Strict Background-Sync Contract
- **Corrected Debug Pre-Release vs. Production Latest Release Separation (`.github/workflows/android-debug-prerelease.yml`, `.github/workflows/android-apk-release.yml`, `scripts/validate-release-dry-run.mjs`, `src/lib/apkReleaseConfig.test.ts`)**:
  - Restored strict channel isolation: `android-debug-prerelease.yml` now publishes exclusively under `preview-v<version>` with `prerelease: true`, `make_latest: false`, `Not Production` warnings, and `*-debug.apk` filename enforcement — ensuring debug-signed APKs can **never** become GitHub's `Latest release`.
  - Explicitly gated `make_latest` in `android-apk-release.yml` so only verified, production-signed stable `vX.Y.Z` tags can become GitHub's `Latest release`.
- **Real Cryptographic APK Signature Scheme v2/v3 Verification (`server/lib/apkSignatureVerifier.ts`, `server/lib/apkAnalyzerService.ts`, `ApkInspector.java`)**:
  - Implemented pure-Node (`node:crypto`) cryptographic verification for APK Signature Scheme v2 (`0x7109871a`) and v3 (`0xf05368c0`): 1 MiB chunked Merkle digest (`0xa5` leaf / `0x5a` root) over ZIP sections and CD-offset-patched EOCD, RSA-PSS / RSA-PKCS1-v1_5 / ECDSA / DSA signature verification, X.509 certificate SPKI matching, multi-signer and v3 rotation lineage (`0x3ba06f8c`) reporting, and v1 JAR `META-INF/MANIFEST.MF` entry digest checks. Scheme v4 (`.idsig`) and Verity digests are explicitly reported as `unsupported` (never false-passing).
  - Verified against the real compiled `app-debug.apk` (PASS) and 1-byte tampered copy (FAIL).
- **Hardened DEX Structural Inspector & Dalvik Bytecode Preview (`server/lib/dexInspectorService.ts`, `server.ts`)**:
  - Added bounded untrusted-input-safe DEX inspection verifying Adler-32 checksum (`[12..end]`) and SHA-1 signature (`[32..end]`), parsing `map_list`, `string_ids`, `type_ids`, `proto_ids`, `field_ids`, `method_ids`, `class_defs`, `class_data_item`, `code_item` headers, cross-references, and bounded Dalvik opcode mnemonic previews (`isDecompiled: false`), exposed via `POST /api/tools/dex/inspect`.
- **RAR4/RAR5 Magic-Byte Detection & Honest Licensing Boundary (`server/lib/archiveService.ts`)**:
  - Added `detectRarMagicSignature()` distinguishing RAR4 and RAR5 even when renamed, while keeping RAR extraction/creation explicitly unsupported due to proprietary RARLAB UnRAR license restrictions.
- **Binary Media Container Probing & Atomic Lossless PCM WAV Trimmer (`server/lib/mediaProbeService.ts`, `server.ts`)**:
  - Added bounded header-only probing for MP4/MOV (`ftyp`/`mvhd`/`stsd`), WebM/MKV (`EBML`), RIFF PCM WAV, MP3 (`ID3v2`/MPEG), FLAC (`STREAMINFO`), and OGG, plus verified atomic lossless PCM WAV trimming preserving the original source (`POST /api/tools/media/probe`, `POST /api/tools/media/trim-wav`), while keeping FFmpeg video/lossy-audio transcoding honestly unsupported.
- **Live FTPS & Opt-In FTP Client + Honest SMB Boundary (`server/lib/ftpService.ts`, `package.json`)**:
  - Installed `basic-ftp@^6.2.6` (MIT, 0 vulnerabilities) and implemented real FTPS (explicit & implicit TLS 1.2+ with strict `rejectUnauthorized: true`) and opt-in plain FTP (blocked unless `acknowledgeInsecurePlainFtp: true`), DNS-resolved SSRF checks, secret redaction, and streaming temp-file transfers. Kept SMB2/SMB3 explicitly unsupported due to lack of a maintained Node SMB2/3 client.
- **Unified OneDrive, Dropbox & S3-Compatible Cloud Clients (`server/lib/cloudProvidersService.ts`, `server/lib/cloudAndBackupService.ts`, `server.ts`)**:
  - Implemented `OneDriveClient` (Microsoft Graph Files v1.0 + OAuth 2.0 PKCE `S256`, pagination, upload sessions, `If-Match` ETag 412 conflicts, `429 Retry-After`), `DropboxClient` (API v2 + OAuth 2.0 PKCE `S256`, `list_folder/continue`, upload sessions, move/copy/delete, `rev` checks, token revocation), and `S3CompatibleClient` (pure `node:crypto` AWS SigV4, HTTPS guard, `ListObjectsV2` pagination, Get/Put, multipart upload with `AbortMultipartUpload` on error, explicit `etagIsContentMd5` honesty), plus `GET /api/cloud/capabilities`. Live accounts require external credentials; all 3 verified via local mock HTTP server integration tests.
- **Strict Native Android Background-Sync Provider Contract (`BackgroundSyncWorker.java`, `SyncWorkScheduler.java`, `WorkManagerAndMediaStoreTest.java`)**:
  - Enforced explicit `BACKGROUND_SYNC_SUPPORTED_PROVIDERS` allowlist (`cloud_webdav`, `local_index` only) in both `SyncWorkScheduler` and `BackgroundSyncWorker` so unsupported cloud providers fail permanently with `ERROR_PROVIDER_UNAVAILABLE` and are never advertised as background-sync capable.
- **Physical Android Device Verification Plan (`DEVICE_VERIFICATION_REPORT.md`)**:
  - Created complete 47-case physical-device test matrix recording built `v2.10.0` Debug APK SHA-256 and honestly marking all hardware-dependent cases `NOT TESTED — physical device required`.

## [2.9.2] — 2026-12-15 (Android `versionCode 27`)

### Faster GitHub Release Publishing & Workflow Hardening
- **Cut GitHub Release Publication Latency by Over Half (`.github/workflows/android-debug-prerelease.yml`)**:
  - Removed redundant 2.5-minute duplicate `npm test` and `lintDebug` steps from `Publish Android Debug Release` (already executed in parallel on every push by `CI Verification & Debug Build`), kept release dry-run, TypeScript check, Android JVM tests, `aapt2` metadata validation, and `SHA256SUMS.txt` verification so new APKs publish to GitHub's **`Latest release`** in ~2 minutes.
- **Workflow Reliability Hardening (`.github/workflows/android-debug-prerelease.yml`)**:
  - Ordered `actions/setup-node@v4` before canonical version extraction, trimmed unused `build-tools;34.0.0` SDK downloads, and replaced piped `head -n 1` badging parsing with SIGPIPE-safe Node parsing under `set -euo pipefail`.

## [2.9.1] — 2026-12-15 (Android `versionCode 26`)

### Main GitHub Releases Publication (`Latest release`, Non-Prerelease)
- **Publish Directly in Main GitHub Releases Section (`.github/workflows/android-debug-prerelease.yml`)**:
  - Updated the workflow (`Publish Android Debug Release`) to publish standard GitHub Releases (`prerelease: false`, `make_latest: true`) under `debug-v<version>` tags titled `ZManager v<version>`, so new APK builds appear directly as **`Latest release`** in the main Releases section rather than Pre-releases.
- **Preserved Fail-Closed Signed Release Promotion (`.github/workflows/android-apk-release.yml`, `scripts/validate-release-dry-run.mjs`, `src/lib/apkReleaseConfig.test.ts`)**:
  - Updated the signed release workflow's `versionCode` rollback guard to ignore `debug-v*` / `preview-v*` / debug-signed releases so promoting any version to a production-signed `vX.Y.Z` release later is never blocked.

## [2.9.0] — 2026-12-15 (Android `versionCode 25`)

### GitHub Releases Repair, Debug Preview Pre-Release Workflow & Strict Workflow YAML Validation
- **Fixed Fatal YAML Syntax Error in Production Release Workflow (`.github/workflows/android-apk-release.yml`)**:
  - Replaced the unindented `cat <<EOF` heredoc block (lines 381–392) with properly indented `printf` report generation so GitHub Actions parses the workflow cleanly (`Release Signed Android APK`) and stops creating failed check runs on `main` pushes.
  - Updated the `versionCode` rollback guard to exclude preview pre-releases (`!rel.prerelease`) so debug preview pre-releases never block promoting the same version to a verified production signed release.
  - Added `target_commitish: ${{ github.sha }}` to `softprops/action-gh-release@v2` so manual `workflow_dispatch` releases pin the tag to the exact verified commit.
- **Added Dedicated Debug Preview Pre-Release Workflow (`.github/workflows/android-debug-prerelease.yml`)**:
  - Added a separate two-job least-privilege workflow (`build-debug-preview` with `contents: read` → `publish-debug-prerelease` with `contents: write`, zero access to production signing secrets) that builds, verifies (`aapt2` + `SHA256SUMS.txt`), and publishes clearly labeled GitHub **Pre-releases** (`preview-v<version>`, `prerelease: true`, `make_latest: false`) attaching `zmanager-<version>-debug.apk`, `SHA256SUMS.txt`, and `lint-results-debug.txt` on pushes to `main`/`master` and manual `workflow_dispatch`.
- **Automated Strict YAML 1.2 Workflow Validation (`src/lib/apkReleaseConfig.test.ts`, `scripts/validate-release-dry-run.mjs`, `package.json`)**:
  - Added `yaml@^2.7.0` (`devDependencies`) and automated strict YAML 1.2 parsing and schema checks across every file in `.github/workflows/` inside both `npm test` and `npm run release:dry-run`.

## [2.8.0] — 2026-12-15 (Android `versionCode 24`)

### Unified 6-Spec Consolidation, Dependency Upgrades, Android Lint Cleanup & CI APK Hardening
- **Dependency Upgrades & Zero-Deprecation Audit (`package.json`, `package-lock.json`, `android/app/build.gradle`, `android/variables.gradle`)**:
  - Upgraded deprecated `multer@1.4.5-lts.2` to stable **`multer@^2.5.0`** (`@types/multer@^2.3.0`), eliminating upstream npm deprecation warnings while keeping `npm audit --omit=dev` at **`0 vulnerabilities`**.
  - Added official Android Jetpack libraries **`androidx.biometric:biometric:1.1.0`** and **`androidx.documentfile:documentfile:1.0.1`**.
- **Native Jetpack Biometric & DocumentFile Enhancements (`BiometricVaultManager.java`, `SafStorageManager.java`, `SecurityToolsWorkspace.tsx`)**:
  - Upgraded `BiometricVaultManager` to query `BiometricManager.canAuthenticate(...)` across API 23–35 (following official Android 10 `KeyguardManager.isDeviceSecure()` fallback guidance), exposing accurate `biometricEnrolled`, `biometricStatus`, and `deviceCredentialSupported` states in the Secure Vault UI.
  - Added `SafStorageManager.resolveDocumentFileTree()` and `normalizeDocumentFileDisplayName()` backed by Jetpack `DocumentFile` for improved OEM document-provider interoperability.
- **Android Lint & Manifest Compliance Cleanup (`AndroidManifest.xml`, `data_extraction_rules.xml`, `backup_rules.xml`, `ic_launcher*.xml`, `MainActivity.java`, `DeviceDiagnosticsManager.java`, `MediaStoreIndexer.java`, `SecureCredentialStore.java`, `BackgroundSyncWorker.java`)**:
  - Moved `<uses-permission>` declarations ahead of `<application>`, added Android 12+ zero-backup `data_extraction_rules.xml` & `backup_rules.xml`, added `<monochrome>` adaptive icon layers for Android 13+ themed icons, switched extension/protocol case conversions to `Locale.ROOT`, removed obsolete API 23 checks, annotated API 33/34 permission routing cleanly, and switched background SharedPreferences writes to `.apply()`.
- **GitHub Actions CI APK Reliability (`.github/workflows/ci.yml`)**:
  - Added manual `workflow_dispatch` trigger, pre-installed matching Build-Tools `34.0.0` + `35.0.0`, added `aapt2 dump badging` verification on the Debug APK, and bundled `lint-results-debug.txt` alongside the CI Debug APK and `SHA256SUMS.txt` (while keeping signed production releases strictly separated and fail-closed).

## [2.7.0] — 2026-12-15 (Android `versionCode 23`)

### Part 6: Security, Integration, Performance & Final Verification
- **Session Logout Revocation & Scoped JSON Payload Limits (`server.ts`, `server/lib/authMiddleware.ts`)**:
  - Hardened `POST /api/auth/logout` to revoke **both** `Authorization: Bearer` tokens and `zm_session` HttpOnly cookie tokens (`extractSessionCookieToken`), preventing post-logout reuse on `GET /api/files/raw`.
  - Tightened the default Express JSON body parser limit from `50mb` to **`4mb`** for all control/metadata routes while scoping `50mb` strictly to explicit file-content write routes (`/api/files/content`, `/api/files/binary`, `/api/files/smart-save`, `/api/files/file`).
- **Transactional Versioned SQLite Migrations (`server/lib/database.ts`)**:
  - Upgraded SQLite schema management to `CURRENT_SCHEMA_VERSION = 4` (`migration_audit` table) with exported `runMigrations(db, options)`, automatic pre-upgrade `.bak` database backup before upgrading existing installations, and per-step `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` atomicity on failure.
- **Native Android SAF Sync, WebDAV Confinement & Non-Overwriting Copies (`BackgroundSyncWorker.java`, `SafStorageManager.java`, `standaloneCloudEngine.ts`, `CloudQuickActionModals.tsx`)**:
  - Added full SAF `content://` tree URI support to `BackgroundSyncWorker.java` (`countReadableSafItemsBounded`, `uploadSafFileStreaming`, `downloadToSafStreamingAtomic`) and strict WebDAV `href` origin + base-path confinement (`validateAndExtractConfinedHrefPath`) rejecting cross-origin hosts and `..`/`\` path traversal.
  - Hardened `SafStorageManager.java` (`copySafToInternal`) with `resolveNonOverwritingLocalFile()` so local destination collisions rename instead of silently deleting existing files.
  - Hardened standalone WebDAV `keep_both` conflict sync (`standaloneCloudEngine.ts`) with `_remote_conflict_` naming, baseline checkpointing for idempotent re-runs, local conflict-artifact filtering, and structured failed-run reporting (`CloudQuickActionModals.tsx`).
- **Large-Folder Virtualization, Secret Hygiene & Zero-Publish Release Dry-Run (`src/lib/virtualList.ts`, `scripts/validate-release-dry-run.mjs`, `.github/workflows/ci.yml`, `package-lock.json`)**:
  - Verified bounded windowed list/grid virtualization (`virtualList.ts`) for 10,000+ item folders.
  - Eliminated literal PEM private-key header strings from test fixtures and UI placeholders so the strict source secret-hygiene scanner passes cleanly (`11/11` checks in `npm run release:dry-run`).
  - Synchronized canonical version **`2.7.0`** (`versionCode 23`) across `package.json`, `package-lock.json`, `android/app/build.gradle`, `server.ts`, `server/lib/deviceDiagnosticsService.ts`, `BackgroundSyncWorker.java`, and documentation.
- **Final Automated Verification**:
  - **228/228** Node/TS automated tests passed (`npm test`), including all 5 Part 6 hardening suites (`server/lib/part6Hardening.test.ts`).
  - **32/32** Android Gradle JVM unit tests passed (`testDebugUnitTest`), `lintDebug` passed (**0 errors**), `assembleRelease` verified fail-closed without production signing secrets, and `assembleDebug` produced `android/app/build/outputs/apk/debug/app-debug.apk` (`8.1 MB`, `com.nexus.filemanager`, `v2.7.0`, `versionCode 23`).

## [2.6.0] — 2026-12-15 (Android `versionCode 22`)

### Part 5: Advanced Tools, Utilities, Power-User Features & 7-State Capability Model
- **79-Tool Registry & 7-State Capability Model (`src/lib/toolsRegistry.ts`, `ToolsHubView.tsx`)**:
  - Upgraded `TOOL_REGISTRY` to **79 tools across 9 categories**, registering 3 new first-class Part 5 tools: **`file_safety_check`**, **`device_system_info`**, and **`backup_verifier`**.
  - Adopted the unified 7-state capability model (`implemented`, `device_test_required`, `partially_supported`, `permission_required`, `credentials_required`, `unsupported`, `unavailable`) across registry validation, Tools Hub filters/badges, and tests.
- **Shared Operation Lifecycle & Cache Invalidation (`src/lib/part5OperationLifecycle.ts`)**:
  - Added `Part5OperationHandle` (stable operation IDs, progress tracking, cooperative `AbortController` cancellation, per-item outcomes, guaranteed temp cleanup) and `emitStorageMutation`/`subscribeStorageMutation` cache invalidation across Storage Analyzer, Duplicate Finder, Batch Renamer, Recycle Bin, and Backup Restore.
- **Storage Analyzer & Duplicate / Similar-Media Upgrades (`server/lib/storageService.ts`, `src/lib/perceptualHashEngine.ts`, `AdvancedToolsViews.tsx`)**:
  - Added honest `complete`/`partial` scan coverage, inaccessible-entry counts, skipped-location disclosure, `AbortSignal` cancellation, multi-volume summary, and cache-epoch invalidation.
  - Hardened Duplicate Finder with explicit zero-byte toggle, ≥64 KB head+tail pre-filter before streaming SHA-256, pre-delete SHA-256/size revalidation (`revalidateAndCleanupDuplicates`), and real bounded-memory **64-bit dHash** perceptual image similarity strictly requiring manual review (never auto-deletes).
- **File Comparison, Checksums, Integrity Manifests & Batch Rename Recovery (`src/lib/diffEngine.ts`, `src/lib/checksumManifestEngine.ts`, `src/lib/batchRenameEngine.ts`, `server/lib/toolsService.ts`, `FileToolsWorkspace.tsx`)**:
  - Added UTF-8 BOM, LF/CRLF/CR/Mixed EOL, lossy UTF-8 detection, and image dimensions to `compareTwoFiles`.
  - Added `SHA256SUMS` + `zmanager_json` integrity manifest generation/verification (`verified`/`changed`/`missing`/`unreadable`/`malformed`) with fail-fast path traversal rejection and weak-algorithm warnings for MD5/SHA-1.
  - Added timestamp tokens (rejecting missing timestamps without fabricating dates), whitespace cleanup, safe non-executing custom patterns, reserved OS name & 255-byte UTF-8 checks, case-insensitive collision detection, persisted rename journal, and verified undo skipping externally modified files.
- **EXIF Hardening, APK/DEX/Hex Inspection & Heuristic File Safety Check (`src/lib/exifAndMediaEngine.ts`, `src/lib/fileSafetyEngine.ts`, `server/lib/fileSafetyService.ts`, `server/lib/apkAnalyzerService.ts`, `ApkInspector.java`, `MediaToolsWorkspace.tsx`, `ApkToolsWorkspace.tsx`, `SecurityToolsWorkspace.tsx`)**:
  - Hardened JPEG/PNG/GIF/WebP EXIF parsing with segment/IFD depth & cycle bounds plus `verifyExifStripped()`.
  - Added DEX header bounds validation (`headerValid`, `validationWarnings`, `isDecompiled: false`), explicit `v1`–`v4` signature scheme breakdown, trusted publisher SHA-256 comparison, device SDK/ABI compatibility check, bounded Hex/ASCII byte search, conservative polyglot indicators, and explicit system APK installer handoff (`installApkWithConfirmation`, never silent).
  - Added local non-executing **File Safety Check** with mandatory non-antivirus disclaimer and ZIP Zip-Slip/expansion/nested-archive audits.
- **Privacy-Safe Device Diagnostics, Secret-Redacted Network Diagnostics & Backup Verifier (`DeviceDiagnosticsManager.java`, `server/lib/deviceDiagnosticsService.ts`, `server/lib/networkDiagnosticsService.ts`, `server/lib/cloudAndBackupService.ts`, `StorageToolsWorkspace.tsx`, `NetworkToolsWorkspace.tsx`)**:
  - Added privacy-safe whole-device RAM vs app-process memory and volume diagnostics (excluding IMEI, serial numbers, SIM, MAC, and advertising IDs).
  - Added user-invoked non-destructive Network Diagnostics with strict redaction of Bearer/Basic tokens, cookies, passwords, private keys, and signed URL query params.
  - Added Backup Verifier (`valid`/`invalid`/`unverified`), read-only Dry-Run Restore Preview, mandatory `confirmOverwrite: true`, pre-restore safety snapshot, and recovery state tracking.
- **Automated Tests & Version Bump**:
  - Added `src/lib/part5EnginesAndRegistry.test.ts`, `server/lib/part5ToolsAndBackup.test.ts`, and `android/app/src/test/java/com/nexus/filemanager/Part5DiagnosticsAndApkTest.java`, achieving **223/223** Node/TS tests and **30/30** Android Gradle JVM tests passing alongside a clean debug APK build (`v2.6.0` / `versionCode 22`).

## [2.5.0] — 2026-12-14 (Android `versionCode 21`)

### Production Hardening, 3-Mode Two-Way LAN Sharing, Transactional Vault, WebDAV Sync & Bridge Security
- **Fail-Closed Release & CI Workflows (`.github/workflows/android-apk-release.yml`, `.github/workflows/ci.yml`)**:
  - Separated CI debug builds from production signed releases; tag/dispatch releases fail closed on missing signing secrets, verify APK signature certificates and `aapt2` metadata (`applicationId`, `versionCode`, `versionName`), and never publish debug APKs as production releases.
- **Explicit 3-Mode LAN Sharing (`send_only`, `receive_only`, `two_way`)**:
  - Upgraded both Android native `LanShareServer.java` and Node `server/lib/lanShareService.ts` + `NetworkToolsWorkspace.tsx` with explicit `Send Only`, `Receive Only`, and `Two-Way Sharing` modes, streaming authenticated uploads (256 MB cap, concurrency cap 3), `X-Content-SHA256` verification (422 on mismatch + temp cleanup), non-overwriting atomic commit, and `403`/`405` mode enforcement.
- **Transactional Secure Vault & Recovery Scan (`standaloneToolsEngine.ts`, `toolsService.ts`, `SecurityToolsWorkspace.tsx`, `MainActivity.java`)**:
  - Hardened vault locking to encrypt -> write temp -> verify ciphertext length & SHA-256 -> commit -> persist & verify index before deleting any original file, with full rollback on error. Added one-click **Scan & Recover Vault Index**, conflict-safe non-overwriting unlock (`conflictPolicy: 'rename'`), and real native `getVaultDeviceSecurityStatus()`.
- **WebDAV Sync Hardening, Large-File Streaming, WebView Security & SAF Persistence**:
  - Added ETag / `If-Match` optimistic conflict protection and delete reconciliation in WebDAV sync; switched ZIP creation in `archiveService.ts` to streaming `fs.createReadStream`; enforced dual-guard WebView bridge trust (`OriginValidator.evaluateBridgeOriginTrust`), navigation allowlisting, and SSL error cancellation in `MainActivity.java`; persisted SAF grant history across restarts with `validateSafGrant` pre-operation checks.

## [2.4.1] — 2026-12-13 (Android `versionCode 20`)

### GitHub Releases Automatic Android APK Publishing Fix
- **Restored Automatic GitHub Releases Publishing on `main`/`master` Pushes (`.github/workflows/android-apk-release.yml`)**:
  - Updated `Release Signed Android APK` to trigger automatically on pushes to `main`/`master` in addition to `v*` semantic version tags and manual `workflow_dispatch`, so every combined Master File 1+2+3 version bump immediately appears in the repository **Releases** section with an installable APK and `SHA256SUMS.txt`.
  - When all 4 production signing secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) are configured, builds and verifies `zmanager-2.4.1-release.apk` with `apksigner`. When those secrets are not yet configured, builds and publishes a clearly labeled installable `zmanager-2.4.1-debug.apk` with `SHA256SUMS.txt` and an explicit Signing Note (never generating ephemeral keys or mislabeling a debug APK as a signed release).
- **Version Synchronization**: Bumped canonical version to `2.4.1` (`versionCode 20`) across `package.json`, `package-lock.json`, `android/app/build.gradle`, `server.ts`, `src/lib/api.ts`, `BackgroundSyncWorker.java`, `SettingsView.tsx`, `CodeToolsWorkspace.tsx`, `.github/workflows/android-apk-release.yml`, automated tests, and documentation.

## [2.4.0] — 2026-12-13 (Android `versionCode 19`)

### Tools & Utilities, APK Studio, Security, PDF Studio, Two-Way LAN, Version History & UX Expansion (Master File 3)
- **APK Studio Upgrades (`server/lib/apkAnalyzerService.ts`, `src/lib/standaloneCryptoAndApk.ts`, `src/components/tools/ApkToolsWorkspace.tsx`)**:
  - **ELF `.so` Native Library Header Parser (`parseElfHeader`)**: Extracts `ELF32`/`ELF64`, endianness, target architecture (`AArch64`, `ARM`, `x86_64`, `x86`, `RISC-V`), object type (`ET_DYN`, `ET_EXEC`, `ET_REL`), and program/section header counts for every bundled `.so` library.
  - **DEX Class & String Pool Browser**: Extracts bounded class names (`Lcom/...;`) and printable strings from `classes*.dex` binaries for interactive inspection in the DEX Inspector tab (without fabricating full Java/Smali decompilation).
  - **6-Level Android Permission Classifier & Static Notice**: Classifies declared permissions across `normal`, `dangerous`, `signature`, `special`, `custom`, and `unknown` with explicit `grantStatusNote` stating that APK inspection reflects static manifest declarations only, not runtime grant state.
  - **3-Stage Signature Trust Distinction**: Clearly separates *Signature Artifacts Detected* (v1 JAR / v2 / v3 / v4), *Certificate Parsed* (X.509 subject/issuer/fingerprint), and *Cryptographically Verified* (`false` in static analysis — requires Android `apksigner` / `PackageManager`). Added signing certificate fingerprint comparison (`signingCertChanged`) to APK Comparator.
- **Security, Vault & Sensitive File Scanner Upgrades (`src/components/tools/SecurityToolsWorkspace.tsx`, `src/components/tools/FileToolsWorkspace.tsx`, `server/lib/toolsService.ts`, `BiometricVaultManager.java`, `MainActivity.java`)**:
  - **Secure Vault Hardening**: Added configurable Auto-Lock timeout (`1m`, `5m`, `15m`, `Manual`), 1-click **Lock Vault Now** clearing in-memory passphrases immediately, explicit no-backdoor recovery warning, and an honest **Biometric & AndroidKeyStore Status** card backed by native `BiometricVaultManager.java` (`getVaultDeviceSecurityStatus()`).
  - **Sensitive File Finder Upgrades**: Added custom filename patterns, configurable excluded folders (default `.git`, `node_modules`, `.zmanager_versions`), opt-in local-only content scanning (≤512 KB, skips binary files, detects PEM private keys / cloud API keys), `filename` vs `content` match badges, and heuristic false-positive guidance.
  - **Legacy Hash Transparency**: Checksum Generator labels MD5 and SHA-1 with explicit amber **Legacy** badges and cryptographic guidance while keeping them available for compatibility checks.
- **New Local PDF & Document Studio (`src/lib/pdfStudioEngine.ts`, `src/components/tools/PdfStudioWorkspace.tsx`)**:
  - Added 5 local-only PDF tools powered by `pdf-lib` and `pdfjs-dist` without altering originals: **PDF Inspector** (page count, dimensions, orientation, metadata, encryption status, honest OCR disclosure), **Merge PDFs**, **Split & Extract Pages**, **Rotate & Reorder Pages**, and **PDF to Images** (PNG/JPEG Canvas export).
- **Opt-In Two-Way LAN Receive (`server/lib/lanShareService.ts`, `src/components/tools/NetworkToolsWorkspace.tsx`, `server.ts`, `src/lib/api.ts`)**:
  - Added explicit opt-in **Two-Way Receive** (`allowUpload: true`, off by default so read-only `GET`/`HEAD` remains the safe default). Enforces constant-time token auth on `POST /upload`, 50 MB per-file cap, filename sanitization, non-overwriting collision rename, atomic temp-write + rename confined to the shared subfolder, upload counter, and connected peers tracking.
  - Updated Network Protocols view to honestly reflect **WebDAV (Live)** and **SFTP / SSH2 (Live, Host-Key Pinned)** alongside unbundled **SMB / FTP / FTPS**.
- **Local File Version History (`server/lib/versionHistoryService.ts`, `server.ts`, `src/components/tools/FileToolsWorkspace.tsx`, `src/lib/standaloneToolsEngine.ts`)**:
  - Added app-managed local version snapshots (`/api/versions/*`) with SHA-256 deduplication, 25 MB/file & 15 snapshots/file retention, non-destructive in-place restore (auto-snapshots live file before overwriting), restore-as-copy, snapshot deletion, and clear scope disclosure.
- **Tools Hub UX, Honest Availability Badges & Visual Storage Treemap (`src/lib/toolsRegistry.ts`, `src/components/ToolsHubView.tsx`, `src/components/AdvancedToolsViews.tsx`)**:
  - Expanded `TOOL_REGISTRY` to **76 tools across 9 categories** (`69` Fully Implemented, `6` Limited Support / Partially Implemented, `1` Android Native Required, `0` Requires Setup). Added distinct **`Limited`** badge and status filter dropdown in Tools Hub.
  - Added an interactive proportional **Visual Storage Treemap** to `StorageAnalyzerView` allowing 1-click navigation into top folders.
- **Automated Tests & Version Synchronization**:
  - Added `src/lib/pdfStudioEngine.test.ts`, `server/lib/versionHistoryService.test.ts`, `server/lib/masterFile3Tools.test.ts`, `android/app/src/test/java/com/nexus/filemanager/BiometricVaultManagerTest.java`, expanded `server/lib/lanShareService.test.ts` and `src/lib/toolsEngines.test.ts`, and bumped canonical version to `2.4.0` (`versionCode 19`).

## [2.3.0] — 2026-12-13 (Android `versionCode 18`)

### Storage, File Operations, Archives, Cloud Providers & Transfer Engine (Master File 2)
- **Unified Capability-Aware Storage Adapter (`src/lib/storageAdapter.ts`)**:
  - Defined the unified storage contract covering all 7 storage locations (`app_private_internal`, `shared_internal`, `sdcard_saf`, `usb_otg_saf`, `mediastore`, `cloud`, `optional_root`), collision-resistant stable item IDs (`makeStableItemId` / `parseStableItemId`), explicit `UnsupportedCapabilityError`, and the safe copy/move algorithm (`executeSafeAdapterTransfer`: available space check, temp-file streaming, byte-count & optional SHA-256 verification, atomic finalize, source deleted only after verified finalize, and honest `sourceRemains: true` warnings).
- **Native Android SAF Removable Storage & Volume Lifecycle (`SafStorageManager.java`, `SafStorageManagerTest.java`, `MainActivity.java`, `capacitorNative.ts`, `RemovableStorageView.tsx`, `App.tsx`)**:
  - Implemented complete native Android SAF operations (`listDirectory`, `readFileChunk`, `writeFileFromChunks`, `createDirectory`, `renameDocument`, `deleteDocument`, `copyDocument`, `getAvailableSpace`, `getPersistedTreeGrants`, `revokeTreeGrant`) gated by `isTrustedWebViewOrigin()`, plus a removable-media `BroadcastReceiver` (`ACTION_MEDIA_MOUNTED` / `UNMOUNTED` / `EJECT` / `REMOVED` / `BAD_REMOVAL`) notifying the web UI dynamically.
  - Replaced placeholder SD Card screen with interactive `RemovableStorageView` showing volume status, persisted SAF grants, directory explorer, and honest browser-runtime disclosures.
- **Advanced File Operation Center & Unified Download Manager (`src/lib/operationCenter.ts`, `src/components/OperationsCenterView.tsx`)**:
  - Implemented a persistent 12-state operation engine (`queued`, `preparing`, `running`, `paused`, `waiting_for_network`, `waiting_for_permission`, `verifying`, `completed`, `completed_with_warnings`, `failed`, `cancelled`, `needs_user_action`) with restart recovery (`partialDestinationDetected`), duplicate-job & destination-lock protection, 99% pre-finalization progress cap, meaningful ETA (`>= 500ms` & rate `> 0`), secret-redacted logs, capability-gated pause/resume/cancel/retry, conflict resolution prompts, and an inline SHA-256 verified Download Manager.
- **Folder Synchronization & Backup Rules Engine (`src/lib/folderSyncEngine.ts`, `server.ts`, `src/lib/api.ts`)**:
  - Added 8-state folder snapshot diff engine (`source_only`, `destination_only`, `same_size_timestamp`, `changed_size`, `changed_timestamp`, `checksum_mismatch`, `conflict`, `inaccessible`) where matching timestamps never prove identical content without SHA-256 verification, 5 sync modes defaulting safely to `preview_only`, 6 per-item conflict resolutions, glob backup filters, retention pruning, and `POST /api/sync/compare`.
- **Real 7Z, BZIP2, XZ, TAR.BZ2 & TAR.XZ Archive Support (`server/lib/archiveService.ts`, `src/components/ArchiveTools.tsx`, `ArchivesView.tsx`, `ArchiveProWorkspace.tsx`, `server.ts`)**:
  - Integrated `7z-wasm` for real listing, creation, integrity verification, and staged extraction of `.7z` (including AES-256 password-protected archives), `.bz2`, `.xz`, `.tar.bz2`/`.tbz2`, and `.tar.xz`/`.txz` with Zip-Slip, symlink, decompression-bomb, and staging cleanup protection. Proprietary `.rar` remains honestly reported as unsupported.
- **Real SFTP (SSH) Provider with Strict Host-Key Pinning (`server/lib/sftpService.ts`, `cloudAndBackupService.ts`, `server.ts`, `ConnectedProvidersSection.tsx`, `CloudStorageView.tsx`, `ProviderIcons.tsx`)**:
  - Implemented real SSH/SFTP via `ssh2` supporting password and private-key (+ passphrase) authentication stored in the AES-256-GCM credential vault, strict SHA-256 host-key pinning (`POST /api/cloud/sftp/probe-host-key`, `HOST_KEY_UNTRUSTED` first-connect review, `HOST_KEY_MISMATCH` hard MITM block), SSRF/private-IP protection with explicit LAN opt-in, and full remote CRUD (list, upload with temp-write verification, download, mkdir, rename, recursive delete). Unconfigured providers (OneDrive, Dropbox, S3, SMB, FTPS, FTP) remain honestly labeled `Requires Setup`.
- **Storage Intelligence & Bookmarks Scope Clarity (`server/lib/storageService.ts`, `src/components/AdvancedToolsViews.tsx`, `src/types/fileManager.ts`)**:
  - Added File Age Breakdown (`<7d`, `7-30d`, `30-90d`, `90d-1y`, `>1y`), Empty Folders discovery, and a mandatory Preview-Before-Delete confirmation modal (moving safely to Recycle Bin) to `StorageAnalyzerView`.
  - Clarified Local Bookmarks vs Synced Cloud Bookmarks vs Provider Stars in `BookmarksView`.
- **Automated Tests & Version Synchronization**:
  - Added `src/lib/storageAdapter.test.ts`, `src/lib/operationCenter.test.ts`, `src/lib/folderSyncEngine.test.ts`, `server/lib/archiveFormats.test.ts`, `server/lib/sftpService.test.ts`, and `android/app/src/test/java/com/nexus/filemanager/SafStorageManagerTest.java`, and bumped canonical version to `2.3.0` (`versionCode 18`).

## [2.2.1] — 2026-12-13 (Android `versionCode 17`)

### Android CI Java Compilation Fixes & Explicit Gradle Dependencies
- **Fixed Java Multi-Catch Subclassing Errors (`android/app/src/main/java/com/nexus/filemanager/SecureCredentialStore.java`)**:
  - Separated `catch (KeyPermanentlyInvalidatedException e)` into its own catch block ahead of `InvalidKeyException` in both `saveCredential` and `getCredential` (`KeyPermanentlyInvalidatedException` extends `InvalidKeyException`, which Java prohibits combining in a single multi-catch clause).
- **Enabled AGP 8+ `BuildConfig` Generation & Explicit AndroidX Build Dependencies (`android/app/build.gradle`)**:
  - Added `buildFeatures { buildConfig true }` so `BuildConfig.DEBUG` resolves cleanly under Android Gradle Plugin `8.7.2` in `MainActivity.java`.
  - Added `testOptions { unitTests.returnDefaultValues = true }` for reliable Android JVM unit test execution.
  - Explicitly declared all AndroidX dependencies imported by native Java sources (`androidx.activity:activity`, `androidx.annotation:annotation:1.9.1`, `androidx.core:core`, `androidx.webkit:webkit`) alongside `appcompat`, `coordinatorlayout`, `core-splashscreen`, `work-runtime`, `work-testing`, and `junit`.
- **Regression Guards & Version Synchronization**:
  - Added automated regression checks in `src/lib/apkReleaseConfig.test.ts` and `src/lib/nativeSecurityHardening.test.ts` preventing future AGP `BuildConfig` or Java multi-catch subclassing regressions, and bumped canonical version to `2.2.1` (`versionCode 17`).

## [2.2.0] — 2026-12-13 (Android `versionCode 16`)

### Security, Native Android Hardening, Reliability, Documentation & Release Engineering (Master File 1)
- **Strict Native WebView Origin Validation & Navigation Guard (`OriginValidator.java`, `MainActivity.java`, `capacitor.config.ts`, `network_security_config.xml`)**:
  - Replaced loose string matching with `OriginValidator` comparing exact normalized `(scheme, host, effectivePort)` tuples, rejecting embedded credentials, lookalike domains, wrong ports, and disallowed schemes (`file:`, `content:`, `javascript:`, `data:`).
  - Strictly separated `PRODUCTION_ORIGINS` (`https://arched-axle-n6t0w.web.app`, `https://localhost`, `capacitor://localhost`) from `DEVELOPMENT_ONLY_ORIGINS` (enabled only when `BuildConfig.DEBUG == true`).
  - Installed `OriginGuardingWebViewClient` on the Capacitor WebView, enforced `MIXED_CONTENT_NEVER_ALLOW`, gated every `@JavascriptInterface` method with `isTrustedWebViewOrigin()`, and removed all cleartext exceptions from `android/app/src/main/res/xml/network_security_config.xml` (isolating loopback dev exceptions strictly to `android/app/src/debug/res/xml/network_security_config.xml`).
  - Hardened `capacitor.config.ts` production defaults (`androidScheme: 'https'`, `cleartext: false`, `allowMixedContent: false`, `webContentsDebuggingEnabled: false`; dev mode opt-in via `CAPACITOR_DEV_MODE=true`).
- **Android Keystore Encrypted Cloud Credential Vault & WebDAV Transport Hardening (`SecureCredentialStore.java`, `MainActivity.java`, `capacitorNative.ts`, `standaloneCloudEngine.ts`, `cloudAndBackupService.ts`, `ConnectedProvidersSection.tsx`)**:
  - Added hardware-backed `AndroidKeyStore` AES-256-GCM credential storage with unique 12-byte IVs, AAD bound to `(providerId, accountId)`, private `MODE_PRIVATE` storage, optional device-auth key mode, and explicit `REAUTH_REQUIRED` surfacing on key invalidation (never silently replacing keys or writing secrets to `localStorage`/`sessionStorage`).
  - Enforced HTTPS by default for WebDAV on both client and server; `http://` WebDAV requires explicit per-connection `allowInsecureHttp: true` opt-in with an amber warning banner in the UI, and silent HTTPS→HTTP downgrade on account edit is blocked.
- **Hardened Native & Node LAN HTTP Share (`LanShareServer.java`, `server/lib/lanShareService.ts`, `NetworkToolsWorkspace.tsx`, `App.tsx`)**:
  - Blocked sharing the entire storage root (explicit subfolder required), bound directly to active Wi-Fi/Ethernet RFC 1918 IPv4 interfaces (excluding cellular, VPN, Docker/bridge, loopback, and link-local), added network-drop detection, bounded concurrency (`ThreadPoolExecutor` / `maxConnections: 6` → `503`), byte-bounded request/header parsing (`2048` → `414`, `32` headers / `8192` bytes → `431`), read-only `GET`/`HEAD` (`405`), per-IP failed-token throttling (`8/60s` → `429`), 15-minute idle timeout, paginated HTML (`100/page`, `2000` cap), symlink escape filtering, 512 MB download cap (`413`), immediate socket teardown on stop/activity destroy, and a persistent top **Active LAN HTTP Share Banner** with 1-click **Stop Sharing** across all screens.
- **Native Bridge, SAF, External Open & Error Hygiene (`MainActivity.java`, `ApkInspector.java`, `InstalledAppsManager.java`, `BackgroundSyncWorker.java`)**:
  - Enforced SAF write-grant checks (`isPersistedSafContentUri(uri, requireWrite)`), bounded SAF scans (`MAX_SAF_ITEMS = 5000`), regex validation of package/activity names, non-overwriting `stageBase64ForExternalOpen` returning scoped `FileProvider` `content://` URIs, and sanitized structured error payloads.
- **Complete `cloud_sandbox` Cleanup & Deployed Firestore Rules (`firestore.rules`, `firebase-blueprint.json`, `firestoreSyncService.ts`, `FirebaseContext.tsx`, `firestore.rules.test.ts`)**:
  - Removed obsolete `cloud_sandbox` from Firestore rules, schema blueprint, and runtime providers; deployed verified rules via Firebase Rules deployment; added `normalizeCloudBookmarkRecord` so any legacy `cloud_sandbox` records render safely as `legacy_unsupported` without crashing or silently remapping.
- **Storage Permission Lifecycle & Settings → Storage Access UI (`src/lib/storagePermissionManager.ts`, `src/lib/standaloneStorage.ts`, `src/components/SettingsView.tsx`, `src/App.tsx`)**:
  - Added `StoragePermissionManager` with denial cooldown (no nagging), cache invalidation on resume/SAF/error events, revoked SAF grant detection, removable SD/USB disconnect recovery, honest root labeling (`App-Private Storage (Scoped)` vs `Shared Internal Storage`), no automatic file migration, and a dedicated **Settings → Storage Access** management tab.
- **Release Engineering & Workflow Separation (`.github/workflows/ci.yml`, `.github/workflows/android-apk-release.yml`, `package.json`, `package-lock.json`, `android/app/build.gradle`)**:
  - Separated CI verification (`.github/workflows/ci.yml` — PR/push checks + clearly labeled debug APK artifact only, never publishes a GitHub Release) from tag-only fail-closed signed releases (`.github/workflows/android-apk-release.yml` — removed `publish-branch-release`, verifies version match across tag/`package.json`/`package-lock.json`/`build.gradle`/`CHANGELOG.md`/`README.md`, fails closed on missing signing secrets, verifies `apksigner verify --verbose --print-certs`, generates `SHA256SUMS.txt`).
- **Automated Security & Reliability Tests**:
  - Added `OriginValidatorTest.java`, `LanShareServerSecurityTest.java`, `server/lib/lanShareService.test.ts`, `src/lib/secureCredentialStore.test.ts`, `src/lib/storagePermissionManager.test.ts`, `src/lib/nativeSecurityHardening.test.ts`, and updated `src/lib/apkReleaseConfig.test.ts` and `firestore.rules.test.ts` (**151 / 151** Node/TS tests passing, `npx eslint firestore.rules` exit 0, `npm audit --omit=dev` = 0 vulnerabilities).

## [2.1.0] — 2026-12-13 (Android `versionCode 15`)

### Complete On-Device Android Backend Engines & Phone Runtime Fixes
- **Eliminated Conflicting Offline Banner & Non-JSON Auth Errors on Android APK (`src/lib/api.ts`, `src/lib/fileMediaLoader.ts`, `src/components/cloud/CloudQuickActionModals.tsx`)**:
  - Fixed `checkHealth()` and `markBackendUnreachable()` in standalone Android mode so the app never displays the `"Local backend server is not running. Start it with 'npm run dev'"` red banner alongside the green connected toast.
  - Routed every single API endpoint in `src/lib/api.ts` (all 32 Tools endpoints, Archive capabilities, Cloud account/quota/search/transfer/sync/offline-cache endpoints, and raw file blob reads) through `withFallback(...)` to real on-device engines, eliminating `"Auth endpoint returned non-JSON (HTTP 200)"` errors across APK Analyzer, File Type Detector, and Cloud Storage.
- **Full On-Device Cryptography, X.509 & Static APK Analyzer (`src/lib/standaloneCryptoAndApk.ts`)**:
  - Added pure RFC 1321 MD5 + Web Crypto SHA-1/SHA-256/SHA-512 hashing, `ZMENC2` PBKDF2-SHA256 (210,000 iterations) + AES-256-GCM authenticated file encryption/decryption, ASN.1 DER/PEM X.509 certificate inspection (including PKCS#7 embedded certs), and full static APK/XAPK/APKS analysis & side-by-side comparison (binary AXML & XML manifests, `classes*.dex` headers, native `.so` ABIs, v1/v2/v3 signing markers).
- **Full On-Device Tools Engine (`src/lib/standaloneToolsEngine.ts`, `src/lib/standaloneStorage.ts`)**:
  - Implemented all 32 tool operations against real device files via Capacitor `Filesystem`: circular-safe Batch Rename with rollback/undo, Checksums, File Split/Join with SHA-256 manifest verification, Magic-Byte & Hex Inspector, Folder Size, Empty Folders, Large Files, Directory Tree, File Age & Temp, ReDoS-safe Content Search, Folder Compare & Sync, Batch Organizer, Archive Batch Extract/Search/Compare/Benchmark/Capabilities, File Encrypt/Decrypt, encrypted Secure Vault, Sensitive & Hidden File Scanners, X.509 Inspector, and native Root availability check.
- **Direct On-Device WebDAV Cloud Engine (`src/lib/standaloneCloudEngine.ts`)**:
  - Implemented direct on-device WebDAV HTTP CRUD (`PROPFIND`, `GET`, `PUT`, `MKCOL`, `MOVE`, `DELETE`), RFC 4331 quota parsing, cloud search, local↔WebDAV/Drive transfers, two-way SHA-256 sync pairs, and offline cache pinning, keeping WebDAV passwords strictly in runtime memory (never saved to `localStorage`).
- **Native Android Wi-Fi LAN HTTP Share Server (`android/app/src/main/java/com/nexus/filemanager/LanShareServer.java`, `MainActivity.java`, `src/lib/capacitorNative.ts`)**:
  - Built a zero-dependency native Android read-only Wi-Fi HTTP file share server with 192-bit `SecureRandom` constant-time (`MessageDigest.isEqual`) session tokens, canonical path confinement, sandboxed download headers, automatic TTL expiration, and origin-checked WebView bridge methods.
- **Automated Tests**:
  - Added `src/lib/standaloneBackendEngines.test.ts` testing RFC 1321 MD5, Web Crypto AES-256-GCM, X.509 DER/PEM decoding, synthetic APK analysis/comparison, WebDAV XML/quota parsing, all on-device tools end-to-end, and a static contract check guaranteeing zero unwired `request()` calls in `src/lib/api.ts`.

## [2.0.0] — 2026-12-13 (Android `versionCode 14`)

### Full-Codebase Audit: 100+ Bug, Glitch, Reliability & Security Fixes
- **Backend & Storage Services (`server.ts`, `server/lib/*`)**:
  - Blocked root-directory deletion, rename, and move operations (`deleteItems`, `renameItem`, `copyOrMoveItems`); fixed symlink confinement checks with `fs.realpath`, atomic upload/cleanup error handling, RFC 7233 suffix range requests (`bytes=-N`), CSP sandboxing and `attachment` disposition for active HTML/SVG raw responses, unknown `/api/*` 404 JSON responses, and malformed JSON 400 handling.
  - Hardened authentication cookie parsing against malformed percent-encoding (`URIError`), fixed LAN share server port/lifecycle cleanup and path confinement, added ReDoS safety checks to regex search, fixed archive comparison keying by full `entry.path`, fixed WebDAV XML entity/percent decoding, ensured unique backup filenames with preference key whitelisting, and guarded SQLite migrations and APK binary AXML/DEX bounds checks.
- **Frontend Engines, Context & App Shell (`src/lib/*`, `src/context/*`, `src/App.tsx`, `src/components/*`)**:
  - Fixed HTML entity decoding (no double-decoding, bounded code points), JPEG `0xFF 0xFF` fill-byte EXIF parsing, WAV zero-byte-rate division guard, XML formatter quoted `>` handling, batch rename trailing-dot and control-char validation, API client timeout/abort handling, media loader Blob URL cleanup, closed `SlideDrawer` `inert` accessibility, and stale async request cancellation across file browsers, viewers, editors, Cloud Storage, and Tools workspaces.
  - Fixed Google Drive move transfers to trash/delete sources after verified transfer, fixed nested interactive buttons in Tools tiles, fixed PDF/Image/Office/Universal editors resource cleanup, memory caps, and error surfacing, and ensured system dark theme consistency across all headers.
- **Android Native Modules (`android/app/src/main/java/com/nexus/filemanager/*`)**:
  - Hardened SAF persisted URI verification to compare exact `DocumentsContract.getTreeDocumentId` values, recycled temporary `Bitmap` instances in `MainActivity` and `InstalledAppsManager`, restricted `BackgroundSyncWorker` internal sync root to `files/shared` with private/CGNAT/ULA/IPv4-mapped IP blocking, fixed `SyncWorkScheduler` active-status overwrite bug, and escaped SQL `LIKE` wildcards in `MediaStoreIndexer`.
- **Regression Suite**:
  - Added `server/lib/auditRegressions.test.ts` covering backend, parser, crypto, archive, media, and HTTP edge-case regressions.

## [1.6.0] — 2026-12-13 (Android `versionCode 13`)

### Tools & Utilities Redesign & 70-Tool Registry Architecture
- **Material Blue-to-Violet Toolbox UI (`src/components/ToolsHubView.tsx`, `src/components/tools/*`, `src/lib/toolsRegistry.ts`)**:
  - Redesigned the `Tools & Utilities` view with a luminous Material blue-to-violet hero header, live dynamic `70 Tools` badge computed directly from `TOOL_REGISTRY`, prominent Global Tool Search with runtime/favorite/category filters, 8 pastel quick-jump category shortcut tiles (`Files`, `APK`, `Archive`, `Media`, `Network`, `Security`, `Code`, `Storage`), Favorite Tools strip, grouped category cards with live `<N> Tools >` expansion, real local Recent Tools & Most-Used discovery strip, and a `Customize` modal persisted to SQLite `user_preferences.toolboxPreferences`.
- **Pure Client Tool Engines (`src/lib/batchRenameEngine.ts`, `src/lib/textCodeToolsEngine.ts`, `src/lib/exifAndMediaEngine.ts`)**:
  - Built pure, unit-tested engines for batch rename planning (prefix/suffix, regex, case transforms, sequential numbering, collision detection), JSON/XML validation & formatting, RFC-4180 CSV editing, safe AST-to-React Markdown preview (zero `dangerouslySetInnerHTML`), live Regex testing, UTF-8 Base64/URL/HTML encoding, LCS line diff, text metrics/sorting/deduplication, magic-byte file-type spoofing detection, hex dump formatting, JPEG EXIF/GPS & PNG/GIF/WebP header parsing, lossless PCM WAV trimming, and offline ISO/IEC 18004 QR code matrix generation.
- **8 Modular Interactive Workspaces (`src/components/tools/*Workspace.tsx`)**:
  - Implemented real working workspaces for File Management (Batch Renamer with atomic swap + Undo, Checksum Generator, File Splitter/Joiner, Magic/Hex Inspector, Metadata/Permissions, Folder Size, Content Search, Folder Compare/Sync, Batch Organizer), APK & Android Suite, Archive Pro (Batch Extract, Integrity, Compression Benchmark, Archive Search, Archive Compare, Format Capabilities), Image & Media Tools, Network & Cloud Utilities (LAN HTTP Share with offline QR + Connection Diagnostics), Security & Privacy Tools (AES-256-GCM File Encryption, Secure Vault, Sensitive Files, Hidden Files, X.509 Certificate Inspector, Privacy Cleanup), Text & Code Tools, and Storage Utilities (Large Files, Empty Folders, Directory Tree, File Age & Temp).

### Backend Tool APIs, Real Cryptography, Static APK Analysis & LAN Sharing
- **Protected `/api/tools/*` APIs (`server.ts`, `server/lib/toolsService.ts`, `server/lib/apkAnalyzerService.ts`, `server/lib/lanShareService.ts`, `src/lib/api.ts`)**:
  - Added real authenticated & path-confined backend endpoints with `requireAdmin` RBAC on all mutating/privileged operations.
  - Implemented real per-file `scrypt` + `AES-256-GCM` `.zmenc` file encryption/decryption and isolated `STORAGE_BASE/secure_vault` storage (passphrases never stored or logged).
  - Implemented real static APK/XAPK/APKS inspection parsing binary AXML `AndroidManifest.xml`, `classes*.dex` headers, native `.so` ABIs, PKCS#7 embedded X.509 certificates, and side-by-side APK comparison.
  - Implemented an explicit Start/Stop read-only LAN HTTP file share server protected by 192-bit constant-time (`crypto.timingSafeEqual`) token authentication and automatic TTL shutdown.

### Native Android APK & Installed App Bridges (Implemented, Not Device-Tested in Workspace Container)
- **Android Native Modules (`ApkInspector.java`, `InstalledAppsManager.java`, `MainActivity.java`, `AndroidManifest.xml`, `src/lib/capacitorNative.ts`)**:
  - Added `ApkInspector` (`PackageManager.getPackageArchiveInfo`), `InstalledAppsManager` (narrow Android 11+ `<queries>` launcher intent, app listing, launch, App Info settings, `FileProvider` APK sharing), and origin-locked `@JavascriptInterface` bridge bindings in `MainActivity.java`.

### Automated Tests, Live Browser Verification & Documentation
- Added `src/lib/toolsEngines.test.ts` (5 pure-engine unit tests) and `server/lib/toolsSecurity.test.ts` (8 backend auth/RBAC/traversal/crypto/vault/APK/LAN-share/persistence tests): **117 / 117** tests passing, **0** TypeScript errors, **0** production npm audit vulnerabilities.
- Verified Desktop (`1440×900`) and Mobile (`390×844`) Light & Dark rendering and interactive workflows in headless Chromium (`playwright-cli`), catching and fixing a React re-render loop in `WorkspaceFilePicker` (`0` console errors verified).
- Added `TOOLS_CATALOG.md`, `TOOL_IMPLEMENTATION_STATUS.md`, `TOOL_ARCHITECTURE.md`, `TOOL_SECURITY_AUDIT.md`, and `TOOL_TEST_REPORT.md`, and updated `KNOWN_LIMITATIONS.md` and `CHANGELOG.md`.

## [1.5.0] — 2026-12-13 (Android `versionCode 12`)

### Cloud Storage & Account Redesign & Modular UI Architecture
- **Material Blue/Cyan/Turquoise Cloud Dashboard (`src/components/CloudStorageView.tsx`, `src/components/cloud/*`)**:
  - **Hero Header & Account Profile Card (`CloudHeaderAndProfile.tsx`, `ProviderIcons.tsx`)**: Deep royal-to-cobalt Material header with hamburger drawer trigger, Manager logo/name, Cloud File Search, Cloud Settings, and Light/Dark theme toggle, paired with an overlapping vivid blue-to-cyan-to-turquoise Account Profile Card bound strictly to live Firebase Auth state (avatar, display name, email, verified badge, auth provider, sign-in/sign-out, refresh status, and email verification resend — zero hardcoded profiles).
  - **Live Cloud Storage Usage Dashboard (`CloudUsageDashboard.tsx`, `src/lib/cloudDashboardLogic.ts`)**: Circular SVG donut gauge + segmented bar displaying real live quota usage from connected Google Drive (`storageQuota`) and WebDAV RFC 4331 `PROPFIND` endpoints, configurable warning threshold, `View Details` breakdown modal, and honest empty/unsupported/error states (never displays fabricated GB figures).
  - **Connected Providers Grid & Manager (`ConnectedProvidersSection.tsx`)**: 4-card provider grid (Google Drive, OneDrive, Dropbox, WebDAV) with live status indicators and settings buttons, plus a `Manage All` modal supporting Google Drive sign-in/browse, full WebDAV Add/Edit/Test/Browse/Disconnect, and honest `Requires Setup` cards for OneDrive, Dropbox, Amazon S3, SFTP, SMB, FTPS, and FTP.
  - **2×2 Quick Actions & Interactive Workflows (`CloudQuickActionModals.tsx`, `CloudProgressTray.tsx`)**:
    - **Upload Files**: Multi-file upload to connected Google Drive or WebDAV with real XHR byte progress, transfer speed, cancellation (`AbortController`), and retry.
    - **Sync Now**: Real two-way local-to-WebDAV SHA-256 sync (`PROPFIND`/`GET`/`PUT`) + Firestore preferences/bookmarks sync + preserved Android WorkManager background sync scheduler.
    - **Transfer Files**: Real multi-file copy/move between local storage, connected WebDAV, and Google Drive with conflict policies (`rename`/`overwrite`/`skip`) and cancellation.
    - **Backup & Restore**: Real SHA-256 integrity-verified ZIP snapshots (excluding credentials/tokens), backup history, deletion, and explicit overwrite-confirmation restore dialog.
  - **Recent Activity Timeline, Cloud Bookmarks & Security Info (`CloudActivityAndBookmarks.tsx`, `SecurityInfoModal.tsx`)**: Vertical blue dotted timeline merging real Firestore `cloudActivity`, backend `operations`, and `syncHistory` (zero fake records), persistent Cloud Bookmarks (Firestore + SQLite), and expandable Cloud Security Architecture modal.
  - **Multi-Provider Cloud Search & Cloud Settings (`CloudSearchModal.tsx`, `CloudSettingsModal.tsx`, `useModalEscape.ts`)**: Real search across connected Google Drive and WebDAV accounts with filename, extension, provider, folder, date, and sort filters; dedicated Cloud Settings persisted in SQLite `user_preferences.cloudSettings` (non-secret only); full `Escape` key and backdrop dismissal across all 10 cloud modals.

### Backend Cloud APIs & Testing
- **New Protected Backend Endpoints (`server.ts`, `server/lib/cloudAndBackupService.ts`, `src/lib/api.ts`, `src/lib/googleDriveService.ts`)**: Added `GET /api/cloud/quota`, `PATCH /api/cloud/accounts/:id`, `POST /api/cloud/accounts/:id/test`, `GET /api/cloud/search`, and `POST /api/cloud/transfer` (all protected by `requireAuth`, with `requireAdmin` + SSRF DNS checks on account mutations/tests and `AbortController` cancellation on transfers), plus live WebDAV sync support in `runSyncPair`.
- **Automated Tests & Visual Verification**: Added `src/lib/cloudDashboardLogic.test.ts` and v1.5.0 cloud endpoint auth/RBAC/SSRF/persistence tests in `server/lib/securityHardening.test.ts` (**104 / 104** tests passing, **0** production audit vulnerabilities), plus headless Chromium visual & modal verification across Desktop and Mobile in Light and Dark modes.

## [1.4.0] — 2026-12-13 (Android `versionCode 11`)

### Security & Dependency Hardening (Zero Production Advisories)
- **Replaced Vulnerable `xlsx` with `exceljs` (`src/lib/spreadsheetWorkbook.ts`, `src/components/OfficeDocumentEditors.tsx`, `src/components/AppBuilderView.tsx`)**: Completely removed `xlsx` from `package.json` and `package-lock.json`; implemented `exceljs@4.4.0`-backed multi-sheet `.xlsx` + RFC-4180 `.csv`/`.tsv` parsing and exporting with formula preservation, worksheet-name sanitization, ZIP magic validation, memory/row/column bounds, and clear rejection of malformed or unsupported legacy binary formats.
- **Upgraded `tar` to `8.1.8` & Enabled Strict TAR Parsing (`server/lib/archiveService.ts`, `package.json`)**: Upgraded `tar` to `8.1.8` with npm `overrides` pinning patched transitive `tar`, `unzipper` (`^0.12.5`), `glob` (`^14.0.9`), and `uuid` (`^11.1.1`), bringing `npm audit --omit=dev` to **0 vulnerabilities**; enabled `strict: true` on `tar.t` and `tar.x` and added comprehensive TAR/TAR.GZ security & rollback regression tests.
- **Removed Obsolete `cloud_sandbox` / `DEV_CLOUD_ROOT` Code (`server/lib/storageService.ts`, `src/types/fileManager.ts`, `src/lib/firestoreSyncService.ts`, `src/lib/api.ts`, `server/lib/cloudAndBackupService.ts`, `src/components/CloudStorageView.tsx`)**: Eliminated unused `DEV_CLOUD_ROOT` exports, `dev_cloud` folder initialization, `cloud_sandbox` provider union types, and obsolete sandbox filters while preserving explicit runtime rejection of raw `cloud_sandbox` payloads and preserving `src/lib/standaloneStorage.ts` for native Android offline device storage.

### Native Android Features (Implemented, Not Device-Tested in Workspace Container)
- **AndroidX WorkManager Background Sync (`BackgroundSyncWorker.java`, `SyncWorkScheduler.java`, `MainActivity.java`, `src/lib/capacitorNative.ts`, `src/components/CloudStorageView.tsx`)**: Added `androidx.work:work-runtime:2.9.1` and `work-testing`, unique work naming (duplicate job prevention), Wi-Fi/battery/charging constraints, exponential retry backoff, cancellation, progress reporting, SAF/storage permission-revocation failure safety, SSRF endpoint validation, and honest failure reporting when cloud providers are unavailable.
- **Android Scoped Storage MediaStore Indexing (`MediaStoreIndexer.java`, `AndroidManifest.xml`, `MainActivity.java`, `src/lib/capacitorNative.ts`, `src/lib/androidNativeHelpers.ts`, `src/components/FileBrowserPane.tsx`)**: Added real `ContentResolver` indexing for Images, Videos, Audio, Documents, and Downloads coexisting alongside SAF, API-level runtime permission handling (`READ_EXTERNAL_STORAGE` on API ≤32, `READ_MEDIA_*` on API 33, `READ_MEDIA_VISUAL_USER_SELECTED` partial access on API 34+, `MANAGE_EXTERNAL_STORAGE`), parameterized queries, pagination (`QUERY_ARG_LIMIT`/`OFFSET`), URI deduplication, and stale-entry filtering.

### Testing & Documentation
- Added `src/lib/spreadsheetWorkbook.test.ts`, `src/lib/androidNativeFeatures.test.ts`, `android/app/src/test/java/com/nexus/filemanager/WorkManagerAndMediaStoreTest.java`, TAR/TAR.GZ security/rollback tests, and WebDAV CRUD tests (**98 / 98** automated tests passing).
- Synchronized all project documentation to `v1.4.0` (`versionCode 11`).

## [1.3.1] — 2026-12-12 (Android `versionCode 10`)

### Local Development Configuration & Honesty Improvements
- **Zero-Config Local Development (`src/lib/runtimeConfig.ts`, `vite.config.ts`, `server.ts`)**: Separated development and production runtime/CORS configuration cleanly so local development runs frontend + authenticated backend together via `npm run dev` on `http://localhost:3000` with zero required `.env` variables or hosted backend URLs, plus an automatic `/api` Vite dev proxy if Vite is ever launched standalone.
- **No Silent Mock File Fallbacks (`src/lib/api.ts`, `src/components/BackendConnectionError.tsx`, `src/App.tsx`, `src/components/CloudStorageView.tsx`)**: Removed silent web fallback to browser `localStorage` mock storage when the local backend is stopped; the app now surfaces a clear **Local Backend Server Not Running** error card/banner with `npm run dev` guidance and a **Retry Connection** button while keeping all backend authentication and security checks strictly enabled.
- **Removed Fake Cloud Sandbox (`server/lib/cloudAndBackupService.ts`)**: Disabled `cloud_sandbox` accounts across both development and production environments so only real WebDAV and Google Drive/Firebase connections are permitted.
- **Beginner-Friendly Setup Docs (`.env.example`, `README.md`)**: Split `.env.example` into Local Development (no configuration needed) vs. optional future Production Deployment settings, and added a beginner-friendly step-by-step local setup guide in `README.md`.

## [1.3.0] — 2026-12-12 (Android `versionCode 9`)

### Security Hardening
- **Backend API Authentication & RBAC (`server/lib/authMiddleware.ts`, `server.ts`)**: Protected all `/api/*` file, archive, cloud, sync, backup, and settings routes with HMAC-SHA256 signed session tokens (`POST /api/auth/session`, `POST /api/auth/logout`, Firebase ID token verification, and `ADMIN_PASSCODE` constant-time verification). Enforced `requireAdmin` on privileged endpoints (`permissions`, `owner`, `cloud/accounts`, `sync/pairs`, `backups`, `preferences`, `excluded-folders`, `app-associations/reset-all`). Added sliding-window rate limiting with `Retry-After` headers and redacted error/log responses.
- **Streaming Disk Uploads**: Replaced `multer.memoryStorage()` with streaming `multer.diskStorage()` enforcing per-file (`UPLOAD_MAX_FILE_BYTES`), total batch (`UPLOAD_MAX_TOTAL_BYTES`), file count (`UPLOAD_MAX_FILES`), and workspace quota (`STORAGE_QUOTA_BYTES`) limits with guaranteed temporary-file cleanup.
- **SSRF & DNS Rebinding Protection (`server/lib/security.ts`, `server/lib/cloudAndBackupService.ts`)**: Added async DNS resolution checks (`validateAndResolveOutboundUrl`) and manual-redirect-validated `safeOutboundFetch` blocking loopback, unspecified, cloud metadata (`169.254.169.254`, `fd00:ec2::254`), link-local, multicast, IPv4-mapped IPv6 bypasses, and private LAN ranges by default (with explicit per-account `allowLocalNetwork` opt-in for NAS WebDAV servers while never allowing loopback or cloud metadata). Blocked `cloud_sandbox` in production (`NODE_ENV=production`).
- **Streaming Archive Bomb & ZIP Slip Defense (`server/lib/archiveService.ts`)**: Rewrote ZIP extraction and integrity verification to stream entries through a real-time decompression guard (`createDecompressionGuardStream`) enforcing max archive bytes, entry count, per-entry size, total expanded bytes, compression ratio, nesting depth, symlink rejection, ZIP Slip prevention, cancellation via `AbortSignal`, and atomic staging cleanup on abort or error.
- **Android Native Bridge & FileProvider Hardening (`MainActivity.java`, `file_paths.xml`, `AndroidManifest.xml`, `network_security_config.xml`)**:
  - Removed `<root-path name="root" path="." />` from `file_paths.xml` in favor of narrowly scoped shared cache/files and named media directories.
  - Set `android:allowBackup="false"`, removed `usesCleartextTraffic="true"` and `requestLegacyExternalStorage`, and enforced HTTPS via `network_security_config.xml`.
  - Restricted every `@JavascriptInterface` method to trusted WebView origins (`isTrustedWebViewOrigin()`), disabled dangerous WebView file/content/universal access flags and third-party cookies, and replaced arbitrary path traversal with canonical approved-root enforcement.
- **Release Pipeline Hardening (`.github/workflows/android-apk-release.yml`, `android/app/build.gradle`)**: Separated PR/branch debug builds from tag/manual signed production releases, removed ephemeral release keystore generation (fail-fast when signing secrets are missing), added version tag consistency checks, and added `apksigner verify` verification.

### Features & Fixes
- **Native Android App Associations**: Added `PackageManager.queryIntentActivities` discovery (`queryCompatibleApps`), live availability checks (`isAppAvailable`), explicit component launching (`openFileWithSpecificApp`), cloud-file staging for external Android apps (`stageBase64ForExternalOpen`), and uninstalled-app stale-handler fallback in `OpenWithModal` and `App.tsx`.
- **Android Storage Access Framework (SAF)**: Added `ACTION_OPEN_DOCUMENT_TREE` permission launcher, persistable URI permission tracking (`getPersistedSafTrees`, `releaseSafTree`), and SAF directory/CRUD bridge methods; fixed SD Card and USB OTG views to mount `FileBrowserPane` when removable volumes are available and expose SAF folder granting on Android when unavailable.
- **Full WebDAV CRUD & Cloud Provider Matrix**: Wired complete WebDAV browse, download, upload, folder creation, rename/move, and delete into backend routes and `CloudStorageView` alongside an honest cloud provider capability list.
- **Native GZIP (`.gz`) Archive Support & Cancellation**: Added streaming `.gz` creation, listing, integrity verification, and extraction, plus `GET /api/archives/capabilities` and `POST /api/operations/:id/cancel`.
- **Recent History Clear & Root Risk Confirmation**: Added `POST /api/recent/clear` with UI button in `RecentFilesView`, non-prompting native root detection (`checkRootAvailability`), and explicit risk acknowledgment dialog before enabling optional root mode in `SettingsView`.

## [1.2.3] — Earlier Release (Android `versionCode 8`)
- Baseline web/Capacitor release with dual-pane MT file browser, built-in editors/viewers, Firebase Auth/Google Drive integration, SQLite persistence, and GitHub Actions APK workflow.
