# ZManager (Manager Android File Manager) — v2.5.0 (`versionCode 21`)

A Material 3 full-stack file manager built against all three Manager Master Specifications, featuring a capability-aware 7-location storage architecture, native Android SAF SD/USB removable storage, a persistent 12-state Operations Center & verified Download Manager, non-destructive Folder Sync comparison engine, persistent user-controlled manual ordering, a full ZIP/7Z/TAR/TAR.GZ/TAR.BZ2/TAR.XZ/GZIP/BZIP2/XZ archive engine (`7z-wasm` + `tar@8.1.8`), live SFTP (SSH with SHA-256 host-key pinning), Google Drive & WebDAV integration, dual-pane explorer, built-in text/code/media/PDF/Office editors, recoverable Recycle Bin, **76-tool Tools & Utilities hub** (including local PDF Studio, ELF/DEX/3-stage APK Studio, Auto-Lock Secure Vault with Android Keystore status, Local File Version History, and opt-in Two-Way LAN HTTP sharing), Storage Intelligence with interactive Visual Storage Treemap, and authenticated Express + SQLite local development.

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
npm test                      # Full automated Node/TypeScript security, SFTP, archive & unit test suite
npx eslint firestore.rules    # Lint Firestore security rules
npm run build                 # Builds production frontend assets into dist/
npm audit --omit=dev          # Production dependency vulnerability check (0 vulnerabilities)
```

---

## Production Deployment (Later, When Ready)

Production settings remain separated from local development:
1. Copy `.env.example` to `.env` and configure Section 2 (`API_SESSION_SECRET`, `CORS_ALLOWED_ORIGINS`, optional `ADMIN_PASSCODE`, and `VITE_API_BASE_URL` only if frontend and backend are hosted on different domains).
2. Run `NODE_ENV=production npm run build && NODE_ENV=production npm start`.

---

## Android CI, Signed Releases & Manual GitHub Branch Protection

ZManager strictly separates CI verification from signed production releases:

1. **CI Verification & Debug Build (`.github/workflows/ci.yml`)**:
   - Triggered on pull requests and pushes to `main`/`master`.
   - Runs `npm ci`, `npm run lint`, `npm test`, `npx eslint firestore.rules`, `npm run build`, `npx cap sync android`, and `./gradlew testDebugUnitTest assembleDebug`.
   - Uploads a clearly labeled debug APK workflow artifact only — **never** publishes a GitHub Release.
2. **Release Signed Android APK (`.github/workflows/android-apk-release.yml`)**:
   - Triggered automatically on pushes to `main`/`master`, semantic version tags (`v*`, e.g., `v2.4.1`), and manual `workflow_dispatch`.
   - Verifies canonical version consistency across the tag/version, `package.json`, `package-lock.json`, `android/app/build.gradle`, `CHANGELOG.md`, and `README.md`.
   - When all 4 persistent keystore secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) are configured, builds and verifies a signed Release APK (`zmanager-2.4.1-release.apk`) with `apksigner verify --verbose --print-certs`. When those secrets are not yet configured, publishes a clearly labeled installable Debug APK (`zmanager-2.4.1-debug.apk`) + `SHA256SUMS.txt` with an explicit Signing Note to GitHub Releases.

### Required Manual GitHub Repository Settings (Branch Protection for `main`)
Because repository settings live outside Git, configure the following manually in **GitHub → Settings → Branches → Branch protection rules** (or **Rulesets**) for `main`:
- [ ] **Require a pull request before merging** (with at least 1 approval where collaborators exist; dismiss stale approvals on new commits).
- [ ] **Require status checks to pass before merging**: select **`Typecheck, Tests, Rules Lint, Web Build & Debug APK`** (from `.github/workflows/ci.yml`) and require branches to be up to date before merging.
- [ ] **Block force pushes** and **block branch deletions** on `main`.
- [ ] **Protect release tags (`v*`)** via a GitHub Tag Ruleset restricting tag creation/deletion to repository maintainers.
- [ ] **Configure the 4 Android signing secrets** in **Settings → Secrets and variables → Actions**: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

---

## Documentation (`v2.4.1` / `versionCode 20`)
- `CHANGELOG.md` — Full release history up to `v2.4.1` (`versionCode 20`).
- `IMPLEMENTATION_STATUS.md` — Master File 1, 2 & 3 implementation matrix and verified feature status.
- `IMPLEMENTATION_AUDIT.md` — Feature-by-feature specification audit.
- `BUG_AND_SECURITY_AUDIT.md` — Security vulnerability remediations, hardening controls, and `npm audit` findings.
- `ARCHITECTURE.md` — System layers, native Android hardening, Keystore vault, StoragePermissionManager, and CI/release pipeline.
- `TEST_REPORT.md` — Exact executed commands, actual test results, and unexecuted environment checks.
- `KNOWN_LIMITATIONS.md` — Honest container, Android device QA, protocol, codec, and manual GitHub setup limitations.
- `MISSING_FEATURES.md` — Remaining environment-blocked or external-credential items.
- `TOOLS_CATALOG.md`, `TOOL_IMPLEMENTATION_STATUS.md`, `TOOL_ARCHITECTURE.md`, `TOOL_SECURITY_AUDIT.md`, `TOOL_TEST_REPORT.md` — 76-tool Tools & Utilities subsystem documentation.