# Tools & Utilities Security Audit — Manager v1.6.0 (`versionCode 13`)

## Threat Model & Implemented Defenses

### 1. Authentication, RBAC & Rate Limiting (`server.ts`, `server/lib/authMiddleware.ts`)
- **Authentication**: Every `/api/tools/*` route is mounted behind the global `/api` `requireAuth` middleware and sliding-window rate limiter. Unauthenticated requests receive `401 Unauthorized`.
- **Role-Based Access Control (`requireAdmin`)**: All mutating or privileged tool endpoints require an `admin` session token (`403 Forbidden` for `user` tokens):
  - `POST /api/tools/batch-rename`
  - `POST /api/tools/split-file`, `POST /api/tools/join-files`
  - `POST /api/tools/folder-sync`, `POST /api/tools/organize-folder`
  - `POST /api/tools/archive/batch-extract`
  - `POST /api/tools/crypto/encrypt`, `POST /api/tools/crypto/decrypt`
  - `POST /api/tools/vault/lock`, `POST /api/tools/vault/unlock`, `DELETE /api/tools/vault/:id`
  - `POST /api/tools/lan-share/start`, `POST /api/tools/lan-share/stop`
- **Read-Only Tool Endpoints**: Inspection/analysis routes (`checksums`, `inspect-magic`, `folder-size`, `empty-folders`, `large-files`, `directory-tree`, `file-age`, `content-search`, `folder-compare`, `archive/search`, `archive/compare`, `archive/benchmark`, `apk/analyze`, `apk/compare`, `apk/upload-analyze`, `sensitive-files`, `hidden-files`, `certificate-inspect`, `vault/list`, `lan-share/status`) require authenticated sessions (`requireAuth`).

### 2. Strict Path Confinement & Traversal Prevention (`server/lib/toolsService.ts`, `server/lib/apkAnalyzerService.ts`, `server/lib/lanShareService.ts`)
- All workspace paths are normalized and resolved through `resolveSafePath(INTERNAL_ROOT, relPath)`.
- Any `../`, encoded traversal, null byte, or symlink escape outside `INTERNAL_ROOT` is rejected with `400 Bad Request`.
- Verified by automated security tests across batch rename, checksums, magic/hex inspection, encryption, APK analysis, and LAN share root selection (`server/lib/toolsSecurity.test.ts`).

### 3. Real Authenticated Encryption & Secure Vault (`server/lib/toolsService.ts`)
- **Algorithm**: `AES-256-GCM` with per-file random 32-byte salt, random 12-byte IV, `crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 })`, and 16-byte authentication tag (`ZMENC1` binary header format).
- **Zero Passphrase Storage**: Passphrases are never written to SQLite, logs, or metadata; wrong passphrases fail GCM authentication immediately without corrupting or writing partial output files.
- **Vault Isolation**: Encrypted vault blobs are stored under `STORAGE_BASE/secure_vault` outside user-browsable `INTERNAL_ROOT`.

### 4. Local LAN HTTP File Sharing Hardening (`server/lib/lanShareService.ts`)
- **Explicit Start/Stop**: Disabled by default; only binds when explicitly started by an admin user.
- **Constant-Time Token Authentication**: Every share generates a cryptographically random 192-bit URL-safe token checked via `crypto.timingSafeEqual` on every request (`?token=...` or `X-Share-Token`). Requests without a valid token receive `401 Unauthorized`.
- **Read-Only & Folder-Confined**: Only `GET`/`HEAD` requests are accepted; all paths are confined strictly inside the chosen share root folder; `Content-Security-Policy` and `X-Content-Type-Options: nosniff` headers are set on responses.
- **Automatic Expiry**: Enforces configurable auto-shutdown TTL (5–180 minutes, default 30 minutes) with automatic server close timer.
- **Offline QR Generation**: Share URL QR codes are rendered locally via `generateQrMatrix()` in `src/lib/exifAndMediaEngine.ts` — the secret share token is never sent to any third-party QR image API.

### 5. Archive & APK Analysis Safety (`server/lib/apkAnalyzerService.ts`, `server/lib/archiveService.ts`)
- APK/XAPK/APKS uploads stream to disk (`multer.diskStorage`, bounded to `UPLOAD_MAX_FILE_BYTES`) and temporary files are unconditionally deleted in `finally`.
- Archive batch extraction reuses `extractArchive()` with streaming decompression bomb, ZIP Slip, symlink rejection, and atomic staging rollback.

### 6. Android Native Bridge Hardening (`MainActivity.java`, `InstalledAppsManager.java`, `AndroidManifest.xml`)
- Every new `@JavascriptInterface` method (`inspectLocalApk`, `listInstalledApps`, `launchInstalledApp`, `openAppSystemSettings`, `shareInstalledAppApk`) calls `isTrustedWebViewOrigin()` before executing.
- `InstalledAppsManager` declares only the narrow `<queries><intent><action MAIN /><category LAUNCHER /></intent></queries>` filter (avoiding broad `QUERY_ALL_PACKAGES` Play Store policy violations) and copies shared APKs into app cache shared via `FileProvider` with `FLAG_GRANT_READ_URI_PERMISSION`.

### 7. Honest Security & Flash-Storage Disclosure
- The Privacy Cleaner workspace explicitly notifies users that modern flash/SSD/Android FBE storage does not support guaranteed multi-pass magnetic-disk wiping, so ZManager never claims fake DoD/Gutmann shredding.

### 8. Dependency Vulnerability Audit
- Command: `npm audit --omit=dev`
- Result: **`found 0 vulnerabilities`**
