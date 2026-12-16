# ZManager (Manager Android File Manager) — v2.10.0 (`versionCode 28`)

A Material 3 full-stack file manager featuring a capability-aware storage architecture, native Android SAF SD/USB removable storage, a persistent 12-state Operations Center & verified Download Manager, non-destructive Folder Sync comparison engine, persistent user-controlled manual ordering, a full ZIP/7Z/TAR/TAR.GZ/TAR.BZ2/TAR.XZ/GZIP/BZIP2/XZ archive engine (`7z-wasm` + `tar@8.1.8` + RAR4/RAR5 magic-byte detection), live SFTP (SSH with SHA-256 host-key pinning), live FTPS (TLS 1.2+ strict certificate verification via `basic-ftp`) & explicit opt-in FTP, Google Drive & WebDAV integration, OAuth 2.0 PKCE OneDrive & Dropbox + AWS SigV4 S3-compatible REST clients (mock-server verified; external credentials required for live accounts), dual-pane explorer, built-in text/code/media/PDF/Office editors, recoverable Recycle Bin, **79-tool Tools & Utilities hub** using a 7-state capability model (including cryptographic APK Signature Scheme v2/v3 verification, hardened structural DEX inspector with Adler-32/SHA-1 verification and Dalvik opcode preview, binary media container probing & verified lossless PCM WAV trimmer, local PDF Studio, Heuristic File Safety Check, Auto-Lock Secure Vault with Android Keystore status, Batch Rename with verified recovery undo, Integrity Manifests, bounded Hex Search, 64-bit dHash Similar Image review, Privacy-Safe Device Diagnostics, Secret-Redacted Network Diagnostics, Backup Verifier & Dry-Run Restore Preview, Local File Version History, and 3-Mode LAN HTTP sharing), Storage Intelligence with interactive Visual Storage Treemap, and authenticated Express + SQLite local development.

---

## Beginner-Friendly Local Development Setup

You do **not** need Render, Railway, Vercel, a hosting account, or a `.env` file to run and develop this project locally. The frontend and authenticated local backend run together on your own machine (or in AI Studio).

### Prerequisites
- **Node.js 22+** (includes `npm` and built-in `node:sqlite`)

### Step-by-Step Quick Start

1. **Install dependencies** (only needed the first time or after package updates):
   ```bash
   npm ci
   ```
2. **Start the local frontend + backend server:**
   ```bash
   npm run dev
   ```
3. **Open the app in your browser:**
   - Visit **`http://localhost:3000`**
   - Both the React UI and the authenticated Express API (`/api/*`) run together on port `3000`.
   - Managed local files and the SQLite database are stored locally inside `workspace_data/`.

### How Local Development Works
- **No production backend URL required:** `VITE_API_BASE_URL` stays empty in development so the frontend calls your local backend directly at `/api/*`.
- **Authentication stays enabled locally:** All `/api/*` endpoints remain protected by HMAC-SHA256 signed session tokens, role checks, and rate limiting. The web app performs the session handshake automatically.
- **No fake fallbacks or mock cloud servers:** If the local backend is stopped in desktop web mode, the app displays a **Local Backend Server Not Running** error screen with a **Retry Connection** button. Obsolete `cloud_sandbox` connections are permanently removed and rejected across Firestore rules, backend, and client.
- **On-device Android standalone mode:** Inside the Capacitor Android APK, file operations, tools, WebDAV (with Android Keystore AES-256-GCM credentials), and LAN HTTP Share run natively on-device without requiring a hosted backend.
- **Optional separate Vite dev server:** If you run `npx vite` separately on port `5173`, `vite.config.ts` automatically proxies `/api/*` to `http://127.0.0.1:3000`.

### Troubleshooting Local Development
- **Seeing "Local Backend Server Not Running"?** Make sure `npm run dev` is running on port `3000`, then click **Retry Connection**.
- **Port 3000 already in use?** Run with another port:
  ```bash
  PORT=3001 npm run dev
  ```

---

## Running Automated Tests & Checks

```bash
npm run lint                  # TypeScript strict type-checking (tsc --noEmit)
npm test                      # Full automated Node/TypeScript security, SFTP, archive, migration & unit test suite
npx eslint firestore.rules    # Lint Firestore security rules
npm run release:dry-run       # Read-only release parity, signing-guard & secret-hygiene dry-run validator
npm run build                 # Builds production frontend assets into dist/
npm audit --omit=dev          # Production dependency vulnerability check (0 vulnerabilities)
```

---

## Production Deployment (Later, When Ready)

Production settings remain separated from local development:
1. Copy `.env.example` to `.env` and configure Section 2 (`API_SESSION_SECRET`, `CORS_ALLOWED_ORIGINS`, optional `ADMIN_PASSCODE`, and `VITE_API_BASE_URL` only if frontend and backend are hosted on different domains).
2. Run `NODE_ENV=production npm run build && NODE_ENV=production npm start`.

---

## Android CI, Fail-Closed Signed Releases & Repository Protection

ZManager strictly separates Continuous Integration (CI) verification from stable production releases:

1. **CI Verification & Debug Build (`.github/workflows/ci.yml`)**:
   - Triggered on `pull_request` (`main`, `master`), development `push` branches (`main`, `master`, `dev/**`, `feature/**`, `fix/**`, `chore/**`), and manual `workflow_dispatch` runs.
   - Uses read-only `contents: read` permissions and has **zero access** to production signing secrets.
   - Runs `npm ci`, `npm run lint`, `npm test`, `npx eslint firestore.rules`, `npm audit --omit=dev`, `npm run release:dry-run`, `npm run build`, `npx cap sync android`, verifies that `./gradlew assembleRelease` fails closed without production signing, runs `./gradlew testDebugUnitTest lintDebug assembleDebug --no-daemon`, and validates the Debug APK with `aapt2 dump badging`.
   - Uploads a clearly labeled CI Debug APK workflow artifact (`zmanager-debug-ci-apk-<run>`) with `SHA256SUMS.txt` and `lint-results-debug.txt` only — **never** publishes a GitHub Release.
2. **Android Debug Pre-Release (`.github/workflows/android-debug-prerelease.yml`)**:
   - Triggered on `push` to `main`/`master` and manual `workflow_dispatch`.
   - Uses two-job least privilege (`build-debug-preview` with `contents: read` → `publish-debug-prerelease` with `contents: write`) and has **zero access** to production signing secrets or the `production-android-release` environment.
   - Runs release dry-run + TypeScript checks, builds and validates `app-debug.apk` with `aapt2` and Android JVM unit tests, re-verifies `SHA256SUMS.txt`, and publishes **strictly as a GitHub Pre-Release** (`prerelease: true`, `make_latest: false`, tag `preview-v<version>`, title `ZManager v<version> (Debug Preview — Not Production)`) attaching `zmanager-<version>-debug.apk` and `SHA256SUMS.txt`. A debug-signed APK can **never** become GitHub's **Latest Release**.
3. **Guarded Production Release (`.github/workflows/android-apk-release.yml`)**:
   - Triggered **only** by an explicit semantic version tag push (`v*`, validated against `^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$`) or a deliberately guarded manual `workflow_dispatch` (requiring exact `release_tag`, `confirm_production_release: RELEASE`, and dispatch from `main`, `master`, or the matching tag). Ordinary pushes to `main`, `master`, or feature branches **never** publish a production-signed release.
   - Enforces least privilege across two jobs inside the protected `production-android-release` GitHub Environment:
     - `build-and-verify-release` (`permissions: contents: read`): validates tag/version parity across `package.json`, `package-lock.json`, `android/app/build.gradle`, `CHANGELOG.md`, and `README.md`; rejects duplicate published release tags and stable `versionCode` rollbacks (ignoring debug-signed and preview pre-releases); enforces fail-closed signing preflight; validates the keystore in `${RUNNER_TEMP}` (`chmod 600`, cleaned up on exit and `if: always()`); compiles `./gradlew testDebugUnitTest assembleRelease --no-daemon`; verifies exact output `android/app/build/outputs/apk/release/app-release.apk` via `apksigner verify --verbose --print-certs` (must match `ANDROID_SIGNING_CERT_SHA256` and not `CN=Android Debug`) and `aapt2 dump badging` (`applicationId`, `versionCode`, `versionName`, and `debuggable=false`); and generates `SHA256SUMS.txt` and `VERIFICATION_REPORT.txt`.
     - `publish-production-release` (`permissions: contents: write`, `needs: build-and-verify-release`, zero signing-secret access): re-verifies `SHA256SUMS.txt` and publishes **only** the verified `zmanager-<version>-release.apk`, `SHA256SUMS.txt`, and `VERIFICATION_REPORT.txt` pinned to `target_commitish: ${{ github.sha }}`. Only non-prerelease production-signed `vX.Y.Z` tags set `make_latest: true`.

### Debug-Signed APK vs. Production-Signed APK
- **Debug-Signed Preview APK (`zmanager-<version>-debug.apk` / `./gradlew assembleDebug`)**: For development, CI, and tester sideloading only. Uses isolated debug signing (`debuggable true`), is tagged `preview-v<version>`, and is published exclusively with `prerelease: true` and `make_latest: false` — never promoted as a stable/latest release.
- **Production Release APK (`zmanager-<version>-release.apk` / `./gradlew assembleRelease`)**: Requires all production signing credentials and expected certificate SHA-256 verification. `android/app/build.gradle` sets `debuggable false` and fails closed via `GradleException` if release assembly is invoked without valid production signing configuration. Only verified stable `vX.Y.Z` production builds may become GitHub's **Latest Release**.

### What Happens When Production Signing Configuration Is Missing
- The release workflow **fails closed** before building or publishing.
- It **never** builds or substitutes a Debug APK, **never** creates a GitHub Release, and **never** uploads an unsigned or mislabeled artifact.
- Local developers and CI can still run all tests and build Debug APKs (`npm run android:apk:debug`) without production signing credentials.

### Production Signing Setup (GitHub Environment Secrets — Do Not Commit Secrets)
Create a protected GitHub Environment named **`production-android-release`** (**Settings → Environments → New environment**, optionally adding Required Reviewers and restricting deployment branches/tags to `main` and `v*`), and add these 5 environment secrets:
- `ANDROID_KEYSTORE_BASE64` — Base64-encoded production `.jks` / PKCS#12 keystore (never commit keystore files to Git).
- `ANDROID_KEYSTORE_PASSWORD` — Keystore password.
- `ANDROID_KEY_ALIAS` — Signing key alias.
- `ANDROID_KEY_PASSWORD` — Key password.
- `ANDROID_SIGNING_CERT_SHA256` — Expected production signing certificate SHA-256 fingerprint (64 hex chars, colons optional).

*(If Google Play App Signing is adopted later, document and pin the upload key certificate SHA-256 in CI and verify the Play-re-signed distribution certificate separately in Play Console.)*

### How to Create a Guarded Production Release
1. Ensure all local CI checks pass:
   ```bash
   npm ci
   npm run lint
   npm test
   npx eslint firestore.rules
   npm run release:dry-run
   npm run build
   npm audit --omit=dev
   ```
2. Verify canonical version parity (`package.json`, `package-lock.json`, `android/app/build.gradle` `versionName` + monotonically incremented `versionCode`, `server.ts`, `CHANGELOG.md`, `README.md`).
3. Merge via PR into `main` with required CI checks passing.
4. Create and push an annotated SemVer tag (e.g. `git tag -a v2.10.0 -m "Release v2.10.0" && git push origin v2.10.0`), **or** trigger **Actions → Release Signed Android APK → Run workflow** on `main` with `release_tag` and `confirm_production_release: RELEASE`.

### Required Manual GitHub Repository Settings (`MANUAL ACTION REQUIRED`)
Because repository rulesets, branch protection, and GitHub Environment secrets live outside Git, configure them manually in GitHub:
1. **`main` Branch Protection** (**GitHub → Settings → Rules → Rulesets → New branch ruleset** or **Settings → Branches → Add branch protection rule** targeting `main`):
   - [ ] Require a pull request before merging (at least 1 approval where collaborators exist; dismiss stale approvals on new commits; require conversation resolution).
   - [ ] Require status checks to pass before merging: select **`Typecheck, Tests, Rules Lint, Web Build & Debug APK`** (from `.github/workflows/ci.yml`) and require branches to be up to date before merging.
   - [ ] Block force pushes and block branch deletions.
   - [ ] Restrict direct pushes to `main` (and enforce rules for administrators where appropriate).
2. **Release Tag Protection (`v*`)** (**GitHub → Settings → Rules → Rulesets → New tag ruleset** targeting `v*`):
   - [ ] Restrict tag creation, updates, and deletions to repository maintainers/admins only.
   - [ ] Block force updates and tag deletions to prevent overwriting published releases.
3. **Protected Release Environment & Signing Secrets** (**GitHub → Settings → Environments → `production-android-release`**):
   - [ ] Restrict deployment branches/tags to `main` and `v*` (and add required reviewers if desired).
   - [ ] Add all 5 signing secrets listed above (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `ANDROID_SIGNING_CERT_SHA256`).

---

## Documentation (`v2.5.0` / `versionCode 21`)
- `CHANGELOG.md` — Full release history up to `v2.5.0` (`versionCode 21`).
- `IMPLEMENTATION_STATUS.md` — Master File 1, 2 & 3 implementation matrix and verified feature status.
- `IMPLEMENTATION_AUDIT.md` — Feature-by-feature specification audit.
- `BUG_AND_SECURITY_AUDIT.md` — Security vulnerability remediations, hardening controls, and `npm audit` findings.
- `ARCHITECTURE.md` — System layers, native Android hardening, Keystore vault, StoragePermissionManager, and CI/release pipeline.
- `TEST_REPORT.md` — Exact executed commands, actual test results, and unexecuted environment checks.
- `KNOWN_LIMITATIONS.md` — Honest container, Android device QA, protocol, codec, and manual GitHub setup limitations.
- `MISSING_FEATURES.md` — Remaining environment-blocked or external-credential items.
- `TOOLS_CATALOG.md`, `TOOL_IMPLEMENTATION_STATUS.md`, `TOOL_ARCHITECTURE.md`, `TOOL_SECURITY_AUDIT.md`, `TOOL_TEST_REPORT.md` — 76-tool Tools & Utilities subsystem documentation.