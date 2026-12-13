# Test & Verification Report — ZManager v2.2.1 (`versionCode 17`)

> All results below reflect exact commands directly executed in this workspace after all `v2.2.1` Android CI compilation fix and dependency updates were completed. No results are fabricated or inferred.

---

## 1. Automated Build, Type Check, Rules Lint, Audit & Test Suite Results

| Check | Command / Tool | Exit Code | Actual Result |
|---|---|---|---|
| **TypeScript Type Check** | `lint_applet` (`tsc --noEmit`) | `0` | **PASS** — 0 TypeScript errors across frontend, server, and test suites |
| **Production Web Build** | `compile_applet` (`vite build`) | `0` | **PASS** — Clean production bundle generated (`dist/`) |
| **Full Automated Test Suite** | `npm test` (`tsx --test src/lib/*.test.ts server/lib/*.test.ts firestore.rules.test.ts`) | `0` | **PASS (151 / 151)** — 151 tests executed, 151 passed, 0 failed, 0 skipped (99.2s) |
| **Firestore Security Rules Lint** | `npx eslint firestore.rules` | `0` | **PASS** — 0 errors, 0 warnings |
| **Firestore Rules Deployment** | Firebase `DeployRules` RPC | `0` | **PASS** — Deployed updated `firestore.rules` (obsolete `cloud_sandbox` removed) |
| **Dependency Security Audit** | `npm audit --omit=dev` | `0` | **PASS** — `found 0 vulnerabilities` |
| **Lockfile Synchronization** | `npm install --package-lock-only` | `0` | **PASS** — Synchronized `package-lock.json` (`2.2.1`) |

### New & Expanded Master File 1 Automated Test Suites (`npm test` — 151 Tests)

- **`server/lib/lanShareService.test.ts` (New — 3 tests)**:
  - Verifies RFC 1918 private IPv4 filtering and exclusion of loopback (`lo`), cellular (`rmnet*`), VPN (`tun*`/`wg*`), Docker/bridge (`docker*`/`br-*`/`veth*`), and link-local (`169.254.*`) interfaces while preferring `wlan*`/`eth*`.
  - Verifies `startLanShare` rejects root/empty/`.` folder paths.
  - Runs live HTTP security checks against `lanShareService`: `401` unauthenticated, `405` on `POST`/`PUT`/`DELETE` with `Allow: GET, HEAD`, `414` on oversized URL (>2048 chars), `431` on >32 headers, paginated HTML splitting 116 files across 2 pages (`100/page`) while hiding symlinks, `HEAD` & `GET` downloads with `attachment` disposition, symlink-escape & path-traversal rejection, per-IP failed-token throttling (`429` + `Retry-After: 60` after 8 failures), token rotation on restart & old-token revocation, and clean server/socket shutdown on `stopLanShare`.
- **`src/lib/secureCredentialStore.test.ts` (New — 3 tests)**:
  - Verifies WebDAV enforces HTTPS by default, requires explicit `allowInsecureHttp: true` for HTTP, blocks silent HTTPS→HTTP downgrade on account update, permanently rejects `cloud_sandbox`, and never writes passwords to `localStorage`/`sessionStorage`.
  - Verifies Android Keystore bridge persistence across simulated process restarts, per-account isolation, removal on delete, and explicit `REAUTH_REQUIRED` marking on Keystore invalidation without silent key replacement.
  - Verifies `normalizeCloudBookmarkRecord` accepts supported providers (`local_internal`, `cloud_gdrive`, `cloud_webdav`) and flags legacy `cloud_sandbox` records as `legacy_unsupported` without crashing or silently remapping.
- **`src/lib/storagePermissionManager.test.ts` (New — 3 tests)**:
  - Verifies honest root labels (`App-Private Storage (Scoped)` vs `Shared Internal Storage`), initial denial + 10-minute cooldown (no nagging), grant after denial, revocation in Android Settings with cache invalidation and no automatic file migration, revoked SAF grant detection, and removable SD Card disconnect recovery.
- **`src/lib/nativeSecurityHardening.test.ts` (Updated — 5 tests)**:
  - Static contract checks verifying `OriginValidator.java`, `OriginGuardingWebViewClient`, `MIXED_CONTENT_NEVER_ALLOW`, origin checks on every `@JavascriptInterface` method in `MainActivity.java`, `SecureCredentialStore.java` AES-256-GCM + AAD + separate `KeyPermanentlyInvalidatedException` catch blocks (preventing Java multi-catch subclass errors), `android/app/build.gradle` `buildFeatures { buildConfig true }`, SAF write-grant checks, `MAX_SAF_ITEMS = 5000`, `LanShareServer.java` bounded `ThreadPoolExecutor` / `414` / `431` / `429` / `405` / `503` / `413`, and absence of `cloud_sandbox` in `firestore.rules` & `firebase-blueprint.json`.
- **`src/lib/apkReleaseConfig.test.ts` & `firestore.rules.test.ts` (Updated)**:
  - Enforces canonical version `2.2.1` (`versionCode 17`), `package-lock.json` parity, AGP 8 `buildConfig true`, `unitTests.returnDefaultValues = true`, explicit AndroidX dependencies (`activity`, `annotation`, `core`, `webkit`, `work-runtime`, `work-testing`), strict `.github/workflows/ci.yml` vs `.github/workflows/android-apk-release.yml` separation (no `publish-branch-release`, no debug APK published as release, fail-closed signing secrets, `apksigner verify`), zero cleartext exceptions in release `network_security_config.xml`, and Firestore rules rejection of `cloud_sandbox`.
- **New Android JUnit Suites (Added, Pending Gradle/JDK Execution)**:
  - `android/app/src/test/java/com/nexus/filemanager/OriginValidatorTest.java`
  - `android/app/src/test/java/com/nexus/filemanager/LanShareServerSecurityTest.java`

---

## 2. Live Runtime & Headless Chromium Browser Verification (`http://localhost:3000`)

- `GET http://localhost:3000/api/health` → `200 OK` (`{"ok":true,"version":"2.2.1"}`).
- **Headless Chromium (`playwright-cli`) Verification at `1440×900`**:
  - **Settings → Storage Access**: Verified `Storage Access` tab renders active storage root (`Local Managed Workspace`), Read & Write capability, permission status, Refresh Permissions button, and Persisted SAF Folder Grants panel.
  - **Cloud Storage → Manage All → Add WebDAV**: Verified entering `http://nas.local/dav` immediately displays the amber **Unencrypted HTTP Warning** banner and mandatory opt-in checkbox while disabling **Connect & Test** until checked.
  - **Tools Hub → Network → LAN Sharing & QR**: Verified subfolder-required notice (`Select a specific subfolder (entire storage root cannot be shared)`), amber **Unencrypted Local HTTP Warning**, mandatory trusted-network confirmation checkbox, and disabled **Start LAN Share** until satisfied.
  - **Browser Console**: **`0 errors, 0 warnings`**.

---

## 3. Checks Intentionally Not Executed / Environment-Blocked

- **Android APK Build (`./gradlew assembleDebug` / `assembleRelease` / `npm run android:apk:*`)**: **NOT EXECUTED** — intentionally deferred per user instruction (`don't build the apk as there are two more files to be sent then build the app`); this container also lacks JDK, Gradle, and Android SDK (`ANDROID_HOME`).
- **Android JUnit Execution (`./gradlew testDebugUnitTest`) & Physical Android Device / Emulator QA**: **NOT EXECUTED** in this container due to absence of JDK/Android SDK/emulator. Must run via `.github/workflows/ci.yml` or local Android Studio + Android 11–15 device.
- **Git Commit / Tag Creation**: **NOT EXECUTED** because `.git` is not initialized in `/app/applet`.
