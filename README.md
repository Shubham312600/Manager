# ZManager (Manager Android File Manager)

A Material 3 full-stack file manager built against `MASTER_SPECIFICATION_Android_File_Manager_Complete.md`, featuring persistent user-controlled manual ordering, a streaming ZIP/TAR/TAR.GZ/GZIP archive engine with decompression-bomb and ZIP Slip protection, dual-pane explorer, built-in text/code/media/PDF viewers, recoverable Recycle Bin, SHA-256 duplicate finder, file comparison, selective App Associations ("Open With"), encrypted-vault WebDAV & Firebase/Google Drive integration, and hardened authentication.

---

## Beginner-Friendly Local Development Setup

You do **not** need Render, Railway, Vercel, a hosting account, or even a `.env` file to run and develop this project locally. The frontend and authenticated local backend run together on your own machine (or in AI Studio).

### Prerequisites
- **Node.js 22+** (includes `npm` and built-in `node:sqlite`)

### Step-by-Step Quick Start

1. **Install dependencies** (only needed the first time or after package updates):
   ```bash
   npm install
   ```
2. **Start the local frontend + backend server:**
   ```bash
   npm run dev
   ```
3. **Open the app in your browser:**
   - Visit **`http://localhost:3000`**
   - Both the React UI and the authenticated Express API (`/api/*`) run together on port `3000`.
   - Managed local files and the SQLite database are stored locally inside `workspace_data/`.

### How Local Development Works (Important Notes)
- **No production backend URL required:** `VITE_API_BASE_URL` stays empty in development so the frontend calls your local backend directly at `/api/*`.
- **Authentication stays enabled locally:** All `/api/*` endpoints remain protected by HMAC-SHA256 signed session tokens, role checks, and rate limiting. The web app performs the session handshake automatically—no API keys or extra setup needed.
- **No fake fallbacks or mock cloud servers:** If the local backend is stopped, the app clearly displays a **Local Backend Server Not Running** error screen with a **Retry Connection** button instead of pretending file operations succeeded. Fake sandbox cloud connections are disabled.
- **Optional separate Vite dev server:** If you ever run `npx vite` separately on port `5173`, `vite.config.ts` automatically proxies `/api/*` to `http://127.0.0.1:3000`.

### Troubleshooting Local Development
- **Seeing "Local Backend Server Not Running"?** Make sure `npm run dev` is running in your terminal and listening on port `3000`, then click **Retry Connection**.
- **Port 3000 already in use?** Run with another port:
  ```bash
  PORT=3001 npm run dev
  ```

---

## Running Automated Tests & Checks

```bash
npm test          # Runs full unit & security integration test suite
npm run lint      # Runs TypeScript type-checking (tsc --noEmit)
npm run build     # Builds production frontend assets into dist/
```

---

## Production Deployment (Later, When Ready)

Production settings are intentionally kept separate from local development so you don't need them now. When you are ready to deploy later:
1. Copy `.env.example` to `.env` and fill in Section 2 (`API_SESSION_SECRET`, `CORS_ALLOWED_ORIGINS`, optional `ADMIN_PASSCODE`, and `VITE_API_BASE_URL` only if frontend and backend are hosted on different domains).
2. Run `NODE_ENV=production npm run build && NODE_ENV=production npm start`.

---

## Android APK & GitHub Actions

This repository includes Capacitor (`@capacitor/android`) and `.github/workflows/android-apk-release.yml`:
- Pull requests and pushes to `main` verify tests/lint and build a **debug APK artifact** only.
- Tagged releases (`v*`, e.g. `v1.4.0`) build a **signed release APK** verified with `apksigner verify` and publish `SHA256SUMS.txt` once your 4 signing secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) are configured in GitHub repository secrets.

---

## Documentation
- `IMPLEMENTATION_AUDIT.md` — Feature-by-feature comparison against the master specification.
- `BUG_AND_SECURITY_AUDIT.md` — Security remediations, bug fixes, and `npm audit` findings (`0` vulnerabilities).
- `IMPLEMENTATION_STATUS.md` — Current verified status by feature area (`v1.4.0` / `versionCode 11`).
- `ARCHITECTURE.md` — System layers, security middleware, database schema, WorkManager, MediaStore, and Android bridge.
- `TEST_REPORT.md` — Exact executed test, build, and browser verification evidence.
- `KNOWN_LIMITATIONS.md` — Honest runtime, codec, cloud driver, and Android SDK limitations.
- `CHANGELOG.md` — Release history (`v1.4.0` / `versionCode 11`).